//! One sync round for a linked wiki: push the outbox, then pull and apply.
//!
//! The network sits behind [`Remote`], so the round runs the same against
//! the Supabase server and against an in-memory fake in tests. Everything
//! that crosses [`Remote`] is ciphertext or a keyed hash.

use std::collections::HashMap;

use loro::LoroError;
use rusqlite::Connection;
use uuid::Uuid;

use base64::{engine::general_purpose::STANDARD as B64, Engine};

use super::change::{AssetRef, Change, Op, MAX_WALL_MS};
use std::sync::Arc;

use super::crypto::{WikiKey, KEY_LEN};
use super::identity::{verify, DeviceKeys, SIGNATURE_LEN};
use super::keylog::Head;
use super::local;
use super::store;
use super::text;

/// Largest change payload the server accepts (`changes_payload_size` in
/// supabase/migrations). Larger changes stay on this device.
pub const MAX_PAYLOAD_BYTES: usize = 10 * 1024 * 1024;

const CHANGE_SIGNATURE: &[u8] = b"tiddly/sync/change-signature/v1";

/// A wiki's current key and, after rotations, its older keys by version,
/// with this device's signing key and every member device's signing key.
#[derive(Clone)]
pub struct WikiCrypto {
    pub wiki_id: Uuid,
    pub key: WikiKey,
    pub key_version: i32,
    pub older: HashMap<i32, OlderKey>,
    /// This device, which signs every change it sends.
    pub signer: Option<(Uuid, Arc<DeviceKeys>)>,
    /// Device id to (account, Ed25519 key), for every certified device of
    /// every member, unlinked ones included: their earlier changes stay valid.
    pub signers: HashMap<Uuid, (Uuid, [u8; KEY_LEN])>,
    /// Whether `signers` was fetched for this round. A change from a device
    /// it lacks asks for a refresh first, and is refused only after one.
    pub signers_fresh: bool,
    /// The key log head this device verified. Every change carries it, so
    /// members notice if the server showed them different logs.
    pub key_log_head: Head,
}

/// A key replaced by a rotation, valid only up to the rotation point.
#[derive(Clone)]
pub struct OlderKey {
    pub key: WikiKey,
    /// The wiki's last sync id when the next key took over.
    pub last_sync_id: i64,
}

impl WikiCrypto {
    pub fn new(wiki_id: Uuid, key: WikiKey, key_version: i32) -> Self {
        Self {
            wiki_id,
            key,
            key_version,
            older: HashMap::new(),
            signer: None,
            signers: HashMap::new(),
            signers_fresh: false,
            key_log_head: Head::of(&[]),
        }
    }

    /// `device_id || signature || key log head || change`, signed over the
    /// wiki, key version and tiddler key too, so it cannot be replayed
    /// elsewhere.
    pub(crate) fn sign(
        &self,
        tiddler_key: &[u8; KEY_LEN],
        change: &[u8],
    ) -> Result<Vec<u8>, SyncError> {
        let (device_id, device) = self
            .signer
            .as_ref()
            .ok_or_else(|| SyncError::Local("this device has no signing key".into()))?;
        let head = self.key_log_head.to_bytes();
        let body = [head.as_slice(), change].concat();
        let signature = device.sign(
            CHANGE_SIGNATURE,
            &self.signed_message(self.key_version, tiddler_key, &body),
        );
        Ok([device_id.as_bytes().as_slice(), &signature, &body].concat())
    }

    /// The change and the writer's key log head inside a signed payload, if
    /// a known device signed it.
    fn verify<'a>(
        &self,
        version: i32,
        tiddler_key: &[u8; KEY_LEN],
        sync_id: i64,
        payload: &'a [u8],
    ) -> Result<(&'a [u8], Head, Uuid), SyncError> {
        if payload.len() < 16 + SIGNATURE_LEN + 40 {
            return Err(SyncError::Corrupt(format!("row {sync_id} is not signed")));
        }
        let (device_id, rest) = payload.split_at(16);
        let (signature, body) = rest.split_at(SIGNATURE_LEN);
        let device_id = Uuid::from_slice(device_id).expect("16 bytes");
        let Some((author, signing)) = self.signers.get(&device_id) else {
            return Err(if self.signers_fresh {
                SyncError::Corrupt(format!(
                    "row {sync_id} is signed by unknown device {device_id}"
                ))
            } else {
                SyncError::StaleKey
            });
        };
        let signature: [u8; SIGNATURE_LEN] = signature.try_into().expect("checked length");
        verify(
            signing,
            CHANGE_SIGNATURE,
            &self.signed_message(version, tiddler_key, body),
            &signature,
        )
        .map_err(|e| SyncError::Corrupt(format!("row {sync_id}: {e}")))?;
        let (head, change) = body.split_at(40);
        Ok((change, Head::from_bytes(head).expect("40 bytes"), *author))
    }

    fn signed_message(&self, version: i32, tiddler_key: &[u8; KEY_LEN], change: &[u8]) -> Vec<u8> {
        [
            self.wiki_id.as_bytes().as_slice(),
            &version.to_be_bytes(),
            tiddler_key,
            change,
        ]
        .concat()
    }

    /// The key that row `sync_id` of `version` was sealed with. A version
    /// this device has no key for means it must fetch the wiki key again; a
    /// row under an older key after that key was replaced is refused, since
    /// a removed member still holds that key.
    pub fn key_for(&self, version: i32, sync_id: i64) -> Result<&WikiKey, SyncError> {
        if version == self.key_version {
            return Ok(&self.key);
        }
        let older = self.older.get(&version).ok_or(SyncError::StaleKey)?;
        if sync_id > older.last_sync_id {
            return Err(SyncError::Corrupt(format!(
                "row {sync_id} uses key version {version} after it was replaced"
            )));
        }
        Ok(&older.key)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemoteRow {
    pub sync_id: i64,
    pub tiddler_key: Vec<u8>,
    pub key_version: i32,
    pub payload: Vec<u8>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum SyncError {
    /// HTTP 402: the account has no active subscription.
    PaymentRequired,
    /// Free plan: the account already owns its maximum of synced wikis.
    WikiLimit,
    /// Free plan: the hourly sync round is spent until the given time.
    RateLimited(Option<chrono::DateTime<chrono::Utc>>),
    /// Free plan: the account's sync storage is full.
    QuotaExceeded,
    /// The wiki key was rotated; fetch the new wrapped key and retry.
    StaleKey,
    Unauthorized,
    /// This device has no copy of the user's secret key: set up keys, or
    /// restore them with the recovery passphrase.
    KeysMissing,
    /// Key setup on a device when the account already has keys: restore
    /// them with the recovery passphrase instead.
    KeysExist,
    Network(String),
    /// A page of rows is over the response limit: ask for fewer.
    ResponseTooLarge,
    /// The server has no such asset, or hides it: both look the same.
    AssetMissing(String),
    /// A unique value, such as a wiki slug, is already taken (errcode 23505).
    Conflict,
    /// A pulled row failed authentication.
    Corrupt(String),
    /// A pulled row is authentic but in a format from a newer app version.
    UpdateRequired(String),
    /// This member's identity key differs from the one this device
    /// remembers: compare safety numbers and confirm before changing keys.
    IdentityChanged(Uuid),
    /// The key transparency log contradicts what this device knows: it was
    /// rewritten, or it shows keys for an account that the account did not
    /// publish.
    KeyLogMismatch(String),
    Local(String),
}

impl From<String> for SyncError {
    fn from(message: String) -> Self {
        SyncError::Local(message)
    }
}

pub trait Remote {
    /// Appends `(tiddler_key, payload)` rows in order.
    fn push(
        &self,
        wiki_id: Uuid,
        device_id: Uuid,
        key_version: i32,
        batch: &[(Vec<u8>, Vec<u8>)],
    ) -> Result<(), SyncError>;
    /// Rows with `sync_id > after`, oldest first.
    fn pull(&self, wiki_id: Uuid, after: i64, limit: usize) -> Result<Vec<RemoteRow>, SyncError>;
    /// Stores an encrypted asset. Storing an object that already exists
    /// succeeds without replacing it, so a retried upload is harmless.
    fn upload_asset(&self, wiki_id: Uuid, object: &str, ciphertext: &[u8])
        -> Result<(), SyncError>;
    fn download_asset(&self, wiki_id: Uuid, object: &str) -> Result<Vec<u8>, SyncError>;
    /// Whether the signed-in member may only read the wiki.
    fn is_viewer(&self, _wiki_id: Uuid) -> Result<bool, SyncError> {
        Ok(false)
    }
    /// Whether the free plan's window on the wiki has closed. The server then
    /// hides the rows that are left, so the last page looks empty.
    fn window_closed(&self, _wiki_id: Uuid) -> Result<bool, SyncError> {
        Ok(false)
    }
}

#[derive(Debug, Default, PartialEq, Eq, serde::Serialize)]
pub struct SyncReport {
    pub pushed: usize,
    pub pulled: usize,
    /// Saved copies written in this round.
    pub copied: usize,
    /// Rows that failed authentication or did not parse, recorded and skipped.
    pub skipped: usize,
    /// Local changes over [`MAX_PAYLOAD_BYTES`], kept off the server.
    pub rejected: usize,
    /// The member is a viewer: nothing was pushed, and the queue stays.
    #[serde(rename = "viewOnly")]
    pub view_only: bool,
    /// The free plan's window closed first: changes may be left to pull.
    #[serde(rename = "windowClosed")]
    pub window_closed: bool,
    /// Key log heads the writers of pulled changes saw, to compare with ours.
    #[serde(skip)]
    pub peer_heads: Vec<Head>,
}

/// A round's local steps. The round calls these between network requests,
/// never across one, so an implementation may hold a lock for each call
/// (the app does) without blocking local saves on the network.
pub trait LocalSide {
    fn device_id(&mut self) -> Result<Uuid, SyncError>;
    /// Encrypts up to `limit` queued changes.
    fn next_push_batch(
        &mut self,
        crypto: &WikiCrypto,
        limit: usize,
    ) -> Result<Option<PushBatch>, SyncError>;
    /// Drops queued changes up to `last_outbox_id` once the server has them.
    fn ack(&mut self, last_outbox_id: i64) -> Result<(), SyncError>;
    fn cursor(&mut self) -> Result<i64, SyncError>;
    /// Writes decrypted remote changes in order, advancing the cursor. Each
    /// comes with its sync id and the account whose device signed it.
    fn apply(&mut self, changes: &[(i64, Uuid, Change)]) -> Result<(), SyncError>;
    /// Records a row that cannot be opened and moves the cursor past it.
    fn skip(&mut self, sync_id: i64, reason: &str) -> Result<(), SyncError>;
    /// Writes and queues the [`local::saved_copies`], once all rows are applied.
    /// Returns how many it made.
    fn keep_saved_copies(&mut self) -> Result<usize, SyncError>;
    /// Whether an older version may have left notes of this wiki unqueued.
    fn needs_backfill(&mut self) -> Result<bool, SyncError>;
    /// Called when it does and a member who may write has pulled every row.
    /// `first_writer` is the device that wrote the server's first row.
    fn pulled_all(&mut self, first_writer: Uuid) -> Result<(), SyncError>;
    /// The notes edited outside the app that wait for the pull.
    fn waiting(&mut self) -> Result<Vec<String>, SyncError> {
        Ok(Vec::new())
    }
    /// Queues them, given every change to them that the pull will bring.
    fn settle(&mut self, _changes: &[Change]) -> Result<(), SyncError> {
        Ok(())
    }
}

pub struct PushBatch {
    pub last_outbox_id: i64,
    /// `(tiddler_key, payload)` in outbox order.
    pub rows: Vec<(Vec<u8>, Vec<u8>)>,
    /// `(object, ciphertext)` to upload before the rows that name them.
    pub assets: Vec<(String, Vec<u8>)>,
    /// Changes in the batch too large to upload, already set aside.
    pub rejected: usize,
}

/// One round: push the outbox in batches, then pull, decrypt and apply.
/// A viewer's round only pulls, since the server refuses their push. A role
/// that cannot be read pushes: the server still decides.
/// A crash between push and ack re-sends the batch; re-applying a change is
/// a no-op, so duplicates are harmless.
///
/// A row that fails authentication is recorded and skipped. Stopping at it
/// would let one bad row (from a buggy or hostile member) halt sync for
/// every device for good, and would add no protection: the AEAD already
/// keeps its content out, and the server can drop rows anyway.
///
/// An authentic row that does not parse comes from a newer app version. It
/// stops the round without moving the cursor, so it applies after an update.
pub fn run_round(
    local: &mut dyn LocalSide,
    remote: &dyn Remote,
    crypto: &WikiCrypto,
    batch_size: usize,
) -> Result<SyncReport, SyncError> {
    let mut report = SyncReport::default();
    let device_id = local.device_id()?;
    report.view_only = remote.is_viewer(crypto.wiki_id).unwrap_or(false);
    // Edits made outside are queued only after every page is seen. A failed look ahead
    // still lets the queue go out, and then ends the round.
    let waiting = local.waiting()?;
    let ahead = match waiting.is_empty() {
        true => Ok(Some(Vec::new())),
        false => pull_ahead(remote, crypto, local.cursor()?, batch_size, &waiting),
    };
    if let Ok(Some(later)) = &ahead {
        local.settle(later)?;
    }
    while let Some(batch) = if report.view_only {
        None
    } else {
        local.next_push_batch(crypto, batch_size)?
    } {
        for (object, ciphertext) in &batch.assets {
            remote.upload_asset(crypto.wiki_id, object, ciphertext)?;
        }
        if !batch.rows.is_empty() {
            remote.push(crypto.wiki_id, device_id, crypto.key_version, &batch.rows)?;
        }
        local.ack(batch.last_outbox_id)?;
        report.pushed += batch.rows.len();
        report.rejected += batch.rejected;
    }
    ahead?;
    let mut limit = batch_size;
    loop {
        let rows = pull_page(remote, crypto.wiki_id, local.cursor()?, &mut limit)?;
        let wiki_id = *crypto.wiki_id.as_bytes();
        let mut opened = Vec::with_capacity(rows.len());
        for row in &rows {
            match crypto
                .key_for(row.key_version, row.sync_id)
                .and_then(|key| {
                    let (change, head, author) = open_row(crypto, key, &wiki_id, row)?;
                    Ok((
                        fetch_asset(remote, crypto.wiki_id, key, change)
                            .map_err(|error| refuse_missing_asset(remote, crypto, row, error))?,
                        head,
                        author,
                    ))
                }) {
                Ok((change, head, author)) => {
                    if !report.peer_heads.contains(&head) {
                        report.peer_heads.push(head);
                    }
                    opened.push((row.sync_id, author, change));
                }
                Err(SyncError::Corrupt(reason)) => {
                    local.apply(&opened)?;
                    report.pulled += opened.len();
                    opened.clear();
                    local.skip(row.sync_id, &reason)?;
                    report.skipped += 1;
                }
                Err(error) => {
                    local.apply(&opened)?;
                    report.pulled += opened.len();
                    return Err(error);
                }
            }
        }
        local.apply(&opened)?;
        report.pulled += opened.len();
        if rows.len() < limit {
            report.window_closed = remote.window_closed(crypto.wiki_id)?;
            // A closed window hides rows, so this was not a full pull. A viewer gets
            // the copies from the editors.
            if !report.view_only && !report.window_closed {
                report.copied = local.keep_saved_copies()?;
                // The round's writes are done, so its report must still get out.
                if let Err(error) = repair(local, remote, crypto) {
                    log::warn!("sync: repair failed, the next round retries: {error:?}");
                }
            }
            return Ok(report);
        }
        limit = (limit * 2).min(batch_size);
    }
}

/// Queues what an older version left unqueued, if it may have.
fn repair(
    local: &mut dyn LocalSide,
    remote: &dyn Remote,
    crypto: &WikiCrypto,
) -> Result<(), SyncError> {
    if local.needs_backfill()? {
        if let Some(device) = first_writer(remote, crypto)? {
            local.pulled_all(device)?;
        }
    }
    Ok(())
}

/// The device that wrote the server's first row. `None` while there is no row
/// to tell by; a nil id if the row can never be opened.
fn first_writer(remote: &dyn Remote, crypto: &WikiCrypto) -> Result<Option<Uuid>, SyncError> {
    let rows = remote.pull(crypto.wiki_id, 0, 1)?;
    let Some(row) = rows.first() else {
        return Ok(None);
    };
    let opened = crypto
        .key_for(row.key_version, row.sync_id)
        .and_then(|key| open_row(crypto, key, crypto.wiki_id.as_bytes(), row));
    Ok(match opened {
        Ok((change, _, _)) => Some(change.hlc.device),
        Err(SyncError::Corrupt(_)) => Some(Uuid::nil()),
        Err(_) => None,
    })
}

/// One page after `after`. A response that is too large makes `limit` smaller.
fn pull_page(
    remote: &dyn Remote,
    wiki_id: Uuid,
    after: i64,
    limit: &mut usize,
) -> Result<Vec<RemoteRow>, SyncError> {
    loop {
        match remote.pull(wiki_id, after, *limit) {
            Err(SyncError::ResponseTooLarge) if *limit > 1 => *limit = (*limit / 4).max(1),
            rows => return rows,
        }
    }
}

/// The changes to `titles` in every page after `after`, without applying any. `None` if the
/// window closed, which hides rows.
fn pull_ahead(
    remote: &dyn Remote,
    crypto: &WikiCrypto,
    mut after: i64,
    batch_size: usize,
    titles: &[String],
) -> Result<Option<Vec<Change>>, SyncError> {
    let (mut changes, mut limit) = (Vec::new(), batch_size);
    loop {
        let rows = pull_page(remote, crypto.wiki_id, after, &mut limit)?;
        for row in &rows {
            let opened = crypto
                .key_for(row.key_version, row.sync_id)
                .and_then(|key| {
                    let (change, ..) = open_row(crypto, key, crypto.wiki_id.as_bytes(), row)?;
                    if !titles.contains(&change.title) {
                        return Ok(None);
                    }
                    fetch_asset(remote, crypto.wiki_id, key, change)
                        .map(Some)
                        .map_err(|error| refuse_missing_asset(remote, crypto, row, error))
                });
            match opened {
                Ok(change) => changes.extend(change),
                Err(SyncError::Corrupt(_)) => {}
                Err(error) => return Err(error),
            }
            after = row.sync_id;
        }
        if rows.len() < limit {
            return Ok((!remote.window_closed(crypto.wiki_id)?).then_some(changes));
        }
        limit = (limit * 2).min(batch_size);
    }
}

/// Encrypts up to `limit` queued changes for `wiki_root`.
pub fn encrypt_outbox(
    conn: &Connection,
    wiki_root: &str,
    crypto: &WikiCrypto,
    limit: usize,
) -> Result<Option<PushBatch>, SyncError> {
    let pending = store::outbox(conn, wiki_root, limit)?;
    let Some((last_outbox_id, _)) = pending.last() else {
        return Ok(None);
    };
    let wiki_id = *crypto.wiki_id.as_bytes();
    let mut rows = Vec::with_capacity(pending.len());
    let mut assets = Vec::new();
    let mut rejected = 0;
    for (_, change) in &pending {
        let (mut change, mut asset) = move_text_to_asset(crypto, change);
        let tiddler_key = crypto.key.tiddler_key(&change.title);
        let mut payload = crypto.key.seal(
            &wiki_id,
            &tiddler_key,
            &crypto.sign(&tiddler_key, &change.to_bytes())?,
        );
        if payload.len() > MAX_PAYLOAD_BYTES {
            if let Some((moved, text_asset)) = move_large_text_to_asset(crypto, &change) {
                payload = crypto.key.seal(
                    &wiki_id,
                    &tiddler_key,
                    &crypto.sign(&tiddler_key, &moved.to_bytes())?,
                );
                change = moved;
                asset = Some(text_asset);
            }
        }
        // The server refuses it, and retrying would hold back every later
        // change, so it stays on this device and is recorded instead.
        if payload.len() > MAX_PAYLOAD_BYTES {
            store::record_too_large(conn, wiki_root, &change.title, payload.len())?;
            rejected += 1;
            continue;
        }
        store::clear_too_large(conn, wiki_root, &change.title)?;
        rows.push((tiddler_key.to_vec(), payload));
        assets.extend(asset);
    }
    Ok(Some(PushBatch {
        last_outbox_id: *last_outbox_id,
        rows,
        assets,
        rejected,
    }))
}

/// A `text` value in a Put's fields is a binary tiddler's base64 or a JSON
/// document (other text sends CRDT updates instead). Base64 is decoded and
/// goes to asset storage, encrypted, and the change keeps only a reference;
/// JSON never decodes as base64, so it stays in the change.
fn move_text_to_asset(crypto: &WikiCrypto, change: &Change) -> (Change, Option<(String, Vec<u8>)>) {
    let Op::Put {
        fields,
        text,
        asset: None,
        text_asset: None,
        entries,
    } = &change.op
    else {
        return (change.clone(), None);
    };
    let Some(Some(encoded)) = fields.get("text") else {
        return (change.clone(), None);
    };
    let Ok(bytes) = B64.decode(encoded.trim()) else {
        return (change.clone(), None);
    };
    let stamp = serde_json::to_string(&change.hlc).expect("Hlc always serializes");
    let object = format!(
        "{}/{}",
        crypto.wiki_id,
        crypto.key.asset_name(&change.title, &stamp)
    );
    let ciphertext = crypto
        .key
        .seal_asset(crypto.wiki_id.as_bytes(), &object, &bytes);
    let mut fields = fields.clone();
    fields.remove("text");
    let moved = Change {
        title: change.title.clone(),
        hlc: change.hlc,
        op: Op::Put {
            fields,
            text: text.clone(),
            asset: Some(AssetRef {
                object: object.clone(),
                bytes: bytes.len() as u64,
            }),
            text_asset: None,
            entries: entries.clone(),
        },
    };
    (moved, Some((object, ciphertext)))
}

/// A whole JSON `text` (a drawing with embedded images) too large for a change row goes to
/// asset storage as UTF-8, like binary text does, instead of never syncing.
fn move_large_text_to_asset(
    crypto: &WikiCrypto,
    change: &Change,
) -> Option<(Change, (String, Vec<u8>))> {
    let Op::Put {
        fields,
        text,
        asset: None,
        text_asset: None,
        entries,
    } = &change.op
    else {
        return None;
    };
    let Some(Some(whole_text)) = fields.get("text") else {
        return None;
    };
    let stamp = serde_json::to_string(&change.hlc).expect("Hlc always serializes");
    let object = format!(
        "{}/{}",
        crypto.wiki_id,
        crypto.key.asset_name(&change.title, &stamp)
    );
    let ciphertext =
        crypto
            .key
            .seal_asset(crypto.wiki_id.as_bytes(), &object, whole_text.as_bytes());
    let mut fields = fields.clone();
    fields.remove("text");
    let moved = Change {
        title: change.title.clone(),
        hlc: change.hlc,
        op: Op::Put {
            fields,
            text: text.clone(),
            asset: None,
            text_asset: Some(AssetRef {
                object: object.clone(),
                bytes: whole_text.len() as u64,
            }),
            entries: entries.clone(),
        },
    };
    Some((moved, (object, ciphertext)))
}

/// Downloads and decrypts a pulled change's asset back into its `text`.
fn fetch_asset(
    remote: &dyn Remote,
    wiki_id: Uuid,
    key: &WikiKey,
    change: Change,
) -> Result<Change, SyncError> {
    let Op::Put {
        mut fields,
        text,
        asset,
        text_asset,
        entries,
    } = change.op
    else {
        return Ok(change);
    };
    let (stored, is_utf8) = match (asset, text_asset) {
        (Some(asset), _) => (asset, false),
        (None, Some(text_asset)) => (text_asset, true),
        (None, None) => {
            return Ok(Change {
                title: change.title,
                hlc: change.hlc,
                op: Op::Put {
                    fields,
                    text,
                    asset: None,
                    text_asset: None,
                    entries,
                },
            })
        }
    };
    let expected_prefix = format!("{wiki_id}/");
    if !stored.object.starts_with(&expected_prefix) {
        return Err(SyncError::Corrupt(format!(
            "asset {} is outside this wiki",
            stored.object
        )));
    }
    let ciphertext = remote.download_asset(wiki_id, &stored.object)?;
    let bytes = key
        .open_asset(wiki_id.as_bytes(), &stored.object, &ciphertext)
        .map_err(|e| SyncError::Corrupt(format!("{}: {e}", stored.object)))?;
    let value = if is_utf8 {
        String::from_utf8(bytes)
            .map_err(|e| SyncError::Corrupt(format!("{}: {e}", stored.object)))?
    } else {
        B64.encode(bytes)
    };
    fields.insert("text".into(), Some(value));
    Ok(Change {
        title: change.title,
        hlc: change.hlc,
        op: Op::Put {
            fields,
            text,
            asset: None,
            text_asset: None,
            entries,
        },
    })
}

/// A row that names an asset nobody uploaded can never be opened, so it is
/// refused. A closed free sync window hides assets too, but then it also hides
/// the row, and the error stands: the row is pulled again in the next round.
fn refuse_missing_asset(
    remote: &dyn Remote,
    crypto: &WikiCrypto,
    row: &RemoteRow,
    error: SyncError,
) -> SyncError {
    let SyncError::AssetMissing(object) = &error else {
        return error;
    };
    match remote.pull(crypto.wiki_id, row.sync_id - 1, 1) {
        Ok(rows) if rows.first() == Some(row) => {
            SyncError::Corrupt(format!("row {} names missing asset {object}", row.sync_id))
        }
        _ => error,
    }
}

/// [`run_round`] over one SQLite connection, writing through `apply`.
pub fn sync_wiki(
    conn: &Connection,
    wiki_root: &str,
    remote: &dyn Remote,
    crypto: &WikiCrypto,
    batch_size: usize,
    apply: &mut dyn FnMut(&Change) -> Result<(), SyncError>,
) -> Result<SyncReport, SyncError> {
    run_round(
        &mut ConnLocal {
            conn,
            wiki_root,
            apply,
        },
        remote,
        crypto,
        batch_size,
    )
}

struct ConnLocal<'a> {
    conn: &'a Connection,
    wiki_root: &'a str,
    apply: &'a mut dyn FnMut(&Change) -> Result<(), SyncError>,
}

impl LocalSide for ConnLocal<'_> {
    fn needs_backfill(&mut self) -> Result<bool, SyncError> {
        Ok(false)
    }

    fn pulled_all(&mut self, _: Uuid) -> Result<(), SyncError> {
        Ok(())
    }

    fn device_id(&mut self) -> Result<Uuid, SyncError> {
        Ok(local::device_id(self.conn)?)
    }

    fn next_push_batch(
        &mut self,
        crypto: &WikiCrypto,
        limit: usize,
    ) -> Result<Option<PushBatch>, SyncError> {
        encrypt_outbox(self.conn, self.wiki_root, crypto, limit)
    }

    fn ack(&mut self, last_outbox_id: i64) -> Result<(), SyncError> {
        Ok(store::ack(self.conn, self.wiki_root, last_outbox_id)?)
    }

    fn cursor(&mut self) -> Result<i64, SyncError> {
        Ok(store::cursor(self.conn, self.wiki_root)?)
    }

    fn apply(&mut self, changes: &[(i64, Uuid, Change)]) -> Result<(), SyncError> {
        for (sync_id, _, change) in changes {
            (self.apply)(change)?;
            store::set_cursor(self.conn, self.wiki_root, *sync_id)?;
        }
        Ok(())
    }

    fn skip(&mut self, sync_id: i64, reason: &str) -> Result<(), SyncError> {
        Ok(store::record_skipped(
            self.conn,
            self.wiki_root,
            sync_id,
            reason,
        )?)
    }

    fn keep_saved_copies(&mut self) -> Result<usize, SyncError> {
        let mut made = 0;
        for (title, copies) in local::saved_copies(self.conn, self.wiki_root)? {
            store::atomic(self.conn, |conn| {
                for change in &copies {
                    (self.apply)(change).map_err(|e| format!("{e:?}"))?;
                    store::record_local(conn, self.wiki_root, change)?;
                }
                text::clear_copy_pending(conn, self.wiki_root, &title)
            })?;
            made += copies.len();
        }
        Ok(made)
    }
}

fn open_row(
    crypto: &WikiCrypto,
    key: &WikiKey,
    wiki_id: &[u8; 16],
    row: &RemoteRow,
) -> Result<(Change, Head, Uuid), SyncError> {
    let tiddler_key: [u8; KEY_LEN] = row.tiddler_key.as_slice().try_into().map_err(|_| {
        SyncError::Corrupt(format!("row {} has a malformed tiddler key", row.sync_id))
    })?;
    let plaintext = key
        .open(wiki_id, &tiddler_key, &row.payload)
        .map_err(|e| SyncError::Corrupt(format!("row {}: {e}", row.sync_id)))?;
    let (signed, head, author) =
        crypto.verify(row.key_version, &tiddler_key, row.sync_id, &plaintext)?;
    let change = Change::from_bytes(signed)
        .map_err(|e| SyncError::UpdateRequired(format!("row {}: {e}", row.sync_id)))?;
    // The payload names its title; it must match the key it was filed under.
    if key.tiddler_key(&change.title) != tiddler_key {
        return Err(SyncError::Corrupt(format!(
            "row {} is filed under the wrong tiddler",
            row.sync_id
        )));
    }
    if change.hlc.wall_ms > MAX_WALL_MS {
        return Err(SyncError::Corrupt(format!(
            "row {} has an impossible time",
            row.sync_id
        )));
    }
    if let Op::Put {
        text: Some(update), ..
    } = &change.op
    {
        text::check_update(update).map_err(|e| match e {
            LoroError::IncompatibleFutureEncodingError(_) => {
                SyncError::UpdateRequired(format!("row {}: {e}", row.sync_id))
            }
            e => SyncError::Corrupt(format!("row {}: {e}", row.sync_id)),
        })?;
    }
    Ok((change, head, author))
}

/// In-memory stand-in for the server, for tests: assigns sync ids in push
/// order, and can reject the next push with a chosen error.
#[cfg(test)]
pub(crate) mod memory {
    use std::cell::RefCell;

    use uuid::Uuid;

    use super::{Remote, RemoteRow, SyncError};

    #[derive(Default)]
    pub(crate) struct MemoryRemote {
        pub(crate) rows: RefCell<Vec<RemoteRow>>,
        pub(crate) reject: RefCell<Option<SyncError>>,
        pub(crate) assets: RefCell<std::collections::BTreeMap<String, Vec<u8>>>,
        /// The signed-in member's role is viewer: the server refuses pushes.
        pub(crate) viewer: std::cell::Cell<bool>,
        pub(crate) role_unreadable: std::cell::Cell<bool>,
        /// Largest page of more than one row, in payload bytes.
        pub(crate) page_bytes: std::cell::Cell<Option<usize>>,
        /// The free sync window closed: rows and assets are hidden.
        pub(crate) hidden: std::cell::Cell<bool>,
        /// Closes the window at the next missing asset.
        pub(crate) hide_after_asset: std::cell::Cell<bool>,
        /// Every pull fails.
        pub(crate) offline: std::cell::Cell<bool>,
    }

    impl Remote for MemoryRemote {
        fn window_closed(&self, _wiki: Uuid) -> Result<bool, SyncError> {
            Ok(self.hidden.get())
        }

        fn is_viewer(&self, _wiki: Uuid) -> Result<bool, SyncError> {
            if self.role_unreadable.get() {
                return Err(SyncError::Network("no role".into()));
            }
            Ok(self.viewer.get())
        }

        fn push(
            &self,
            _wiki: Uuid,
            _device: Uuid,
            key_version: i32,
            batch: &[(Vec<u8>, Vec<u8>)],
        ) -> Result<(), SyncError> {
            if self.viewer.get() {
                return Err(SyncError::Unauthorized);
            }
            if let Some(error) = self.reject.borrow_mut().take() {
                return Err(error);
            }
            let mut rows = self.rows.borrow_mut();
            for (tiddler_key, payload) in batch {
                let sync_id = rows.len() as i64 + 1;
                rows.push(RemoteRow {
                    sync_id,
                    tiddler_key: tiddler_key.clone(),
                    key_version,
                    payload: payload.clone(),
                });
            }
            Ok(())
        }

        fn pull(&self, _wiki: Uuid, after: i64, limit: usize) -> Result<Vec<RemoteRow>, SyncError> {
            if self.offline.get() {
                return Err(SyncError::Network("offline".into()));
            }
            if self.hidden.get() {
                return Ok(Vec::new());
            }
            let page: Vec<RemoteRow> = self
                .rows
                .borrow()
                .iter()
                .filter(|r| r.sync_id > after)
                .take(limit)
                .cloned()
                .collect();
            let bytes: usize = page.iter().map(|r| r.payload.len()).sum();
            if limit > 1 && self.page_bytes.get().is_some_and(|max| bytes > max) {
                return Err(SyncError::ResponseTooLarge);
            }
            Ok(page)
        }

        fn upload_asset(
            &self,
            _wiki: Uuid,
            object: &str,
            ciphertext: &[u8],
        ) -> Result<(), SyncError> {
            self.assets
                .borrow_mut()
                .entry(object.to_string())
                .or_insert_with(|| ciphertext.to_vec());
            Ok(())
        }

        fn download_asset(&self, _wiki: Uuid, object: &str) -> Result<Vec<u8>, SyncError> {
            self.assets.borrow().get(object).cloned().ok_or_else(|| {
                self.hidden.set(self.hide_after_asset.get());
                SyncError::AssetMissing(object.into())
            })
        }
    }
}
