//! One sync round for a linked wiki: push the outbox, then pull and apply.
//!
//! The network sits behind [`Remote`], so the round runs the same against
//! the Supabase server and against an in-memory fake in tests. Everything
//! that crosses [`Remote`] is ciphertext or a keyed hash.

use rusqlite::Connection;
use uuid::Uuid;

use super::change::Change;
use super::crypto::{WikiKey, KEY_LEN};
use super::local;
use super::store;

pub struct WikiCrypto {
    pub wiki_id: Uuid,
    pub key: WikiKey,
    pub key_version: i32,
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
    /// The wiki key was rotated; fetch the new wrapped key and retry.
    StaleKey,
    Unauthorized,
    Network(String),
    /// A pulled row failed authentication or did not parse.
    Corrupt(String),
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
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct SyncReport {
    pub pushed: usize,
    pub pulled: usize,
}

/// Pushes queued local changes, then pulls and applies remote ones through
/// `apply` (which writes to disk). The cursor advances row by row, so a
/// failure resumes where it stopped. A crash between push and ack re-sends
/// the batch; re-applying a change is a no-op, so duplicates are harmless.
pub fn sync_wiki(
    conn: &Connection,
    wiki_root: &str,
    remote: &dyn Remote,
    crypto: &WikiCrypto,
    batch_size: usize,
    apply: &mut dyn FnMut(&Change) -> Result<(), SyncError>,
) -> Result<SyncReport, SyncError> {
    let mut report = SyncReport::default();
    let wiki_id = *crypto.wiki_id.as_bytes();
    let device_id = local::device_id(conn)?;

    loop {
        let pending = store::outbox(conn, wiki_root, batch_size)?;
        let Some((last_id, _)) = pending.last() else {
            break;
        };
        let batch: Vec<(Vec<u8>, Vec<u8>)> = pending
            .iter()
            .map(|(_, change)| {
                let tiddler_key = crypto.key.tiddler_key(&change.title);
                let payload = crypto.key.seal(&wiki_id, &tiddler_key, &change.to_bytes());
                (tiddler_key.to_vec(), payload)
            })
            .collect();
        remote.push(crypto.wiki_id, device_id, crypto.key_version, &batch)?;
        store::ack(conn, wiki_root, *last_id)?;
        report.pushed += batch.len();
    }

    loop {
        let rows = remote.pull(crypto.wiki_id, store::cursor(conn, wiki_root)?, batch_size)?;
        for row in &rows {
            let change = open_row(&crypto.key, &wiki_id, crypto.key_version, row)?;
            apply(&change)?;
            store::set_cursor(conn, wiki_root, row.sync_id)?;
            report.pulled += 1;
        }
        if rows.len() < batch_size {
            break;
        }
    }
    Ok(report)
}

fn open_row(
    key: &WikiKey,
    wiki_id: &[u8; 16],
    key_version: i32,
    row: &RemoteRow,
) -> Result<Change, SyncError> {
    if row.key_version != key_version {
        return Err(SyncError::StaleKey);
    }
    let tiddler_key: [u8; KEY_LEN] = row.tiddler_key.as_slice().try_into().map_err(|_| {
        SyncError::Corrupt(format!("row {} has a malformed tiddler key", row.sync_id))
    })?;
    let plaintext = key
        .open(wiki_id, &tiddler_key, &row.payload)
        .map_err(|e| SyncError::Corrupt(format!("row {}: {e}", row.sync_id)))?;
    let change = Change::from_bytes(&plaintext)
        .map_err(|e| SyncError::Corrupt(format!("row {}: {e}", row.sync_id)))?;
    // The payload names its title; it must match the key it was filed under.
    if key.tiddler_key(&change.title) != tiddler_key {
        return Err(SyncError::Corrupt(format!(
            "row {} is filed under the wrong tiddler",
            row.sync_id
        )));
    }
    Ok(change)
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
    }

    impl Remote for MemoryRemote {
        fn push(
            &self,
            _wiki: Uuid,
            _device: Uuid,
            key_version: i32,
            batch: &[(Vec<u8>, Vec<u8>)],
        ) -> Result<(), SyncError> {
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
            Ok(self
                .rows
                .borrow()
                .iter()
                .filter(|r| r.sync_id > after)
                .take(limit)
                .cloned()
                .collect())
        }
    }
}
