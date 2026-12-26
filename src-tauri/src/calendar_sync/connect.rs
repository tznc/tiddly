//! Signing in to each provider, and opening its calendars.

use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use chrono::SecondsFormat;
use rusqlite::Connection;

use super::api::{load_secret, Access, Api, OAuthSession};
use super::caldav::{self, BasicAccess, CalDavCalendar, ICLOUD};
use super::google::{self, GoogleCalendar};
use super::microsoft::{self, MicrosoftCalendar};
use super::oauth::{OAuthApp, SignIn};
use super::round::since;
use super::service::{account_id, lock, CalendarSync};
use super::sides::{Remote, RemoteCalendar, RemoteError};
use super::store::{self, Account, Calendar, Provider};
use crate::app_core::AppResult;

const SIGN_IN_LIMIT: Duration = Duration::from_secs(10 * 60);

/// Tiddly's registration at a provider. `None` in a build without one, and for iCloud.
fn oauth_app(provider: Provider) -> Option<OAuthApp> {
    let given = |id: Option<&'static str>| id.filter(|id| !id.is_empty());
    match provider {
        Provider::Google => Some(OAuthApp {
            auth_url: "https://accounts.google.com/o/oauth2/v2/auth",
            token_url: "https://oauth2.googleapis.com/token",
            client_id: given(option_env!("TIDDLY_GOOGLE_CLIENT_ID"))?,
            client_secret: given(option_env!("TIDDLY_GOOGLE_CLIENT_SECRET")),
            redirect_host: "127.0.0.1",
            scope: "https://www.googleapis.com/auth/calendar.events \
                    https://www.googleapis.com/auth/calendar.calendarlist.readonly",
            required_scopes: &[
                "https://www.googleapis.com/auth/calendar.events",
                "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
            ],
            extra: &[("access_type", "offline"), ("prompt", "consent")],
        }),
        Provider::Microsoft => Some(OAuthApp {
            auth_url: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
            token_url: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
            client_id: given(option_env!("TIDDLY_MICROSOFT_CLIENT_ID"))?,
            client_secret: None,
            redirect_host: "localhost",
            scope: "Calendars.ReadWrite offline_access User.Read",
            // The user cannot switch one off, and the reply may write them in another form.
            required_scopes: &[],
            extra: &[("prompt", "select_account")],
        }),
        Provider::Icloud => None,
    }
}

/// The providers that this build can sign in to.
pub(crate) fn providers() -> Vec<Provider> {
    let offered = |provider: &Provider| {
        cfg!(desktop) && (*provider == Provider::Icloud || oauth_app(*provider).is_some())
    };
    Provider::ALL.into_iter().filter(offered).collect()
}

/// The access token that a sign-in just gave.
struct Fresh(String);

impl Access for Fresh {
    fn header(&self, refused: Option<&str>) -> Result<String, RemoteError> {
        match refused {
            Some(_) => Err(RemoteError::SignedOut),
            None => Ok(format!("Bearer {}", self.0)),
        }
    }
}

fn account(provider: Provider, label: &str) -> Account {
    Account {
        id: account_id(provider, label),
        provider,
        label: label.to_string(),
    }
}

impl CalendarSync {
    /// Waits until the user has signed in on the page that `open` shows. Returns the account and
    /// its secret.
    pub(crate) fn sign_in_browser(
        &self,
        provider: Provider,
        open: &dyn Fn(&str) -> AppResult<()>,
    ) -> AppResult<(Account, String)> {
        let app = oauth_app(provider).ok_or("This build cannot sign in to this service.")?;
        self.sign_in_cancelled.store(false, Ordering::Relaxed);
        let sign_in = SignIn::start(app)?;
        open(sign_in.url())?;
        let http = self.http.as_ref();
        let tokens = sign_in.finish(http, SIGN_IN_LIMIT, &self.sign_in_cancelled)?;
        let secret = tokens
            .refresh
            .ok_or("The sign-in gave no lasting access.")?;
        let api = Api::new(self.http.clone(), Arc::new(Fresh(tokens.access)));
        let label = match provider {
            Provider::Google => google::account(&api),
            _ => microsoft::account_label(&api),
        };
        Ok((account(provider, &label?), secret))
    }

    pub(crate) fn sign_in_icloud(&self, email: &str, password: &str) -> AppResult<Account> {
        let access = Arc::new(BasicAccess::new(email, password));
        match caldav::calendars(self.http.clone(), access, ICLOUD) {
            Ok(_) => Ok(account(Provider::Icloud, email)),
            Err(RemoteError::SignedOut) => Err("Apple did not accept this email and password. \
                 Use an app-specific password, not the one of your Apple Account."
                .into()),
            Err(error) => Err(error.into()),
        }
    }

    fn session(&self, account: &Account) -> Result<Arc<dyn Access>, RemoteError> {
        let mut sessions = lock(&self.sessions);
        if let Some(session) = sessions.get(&account.id) {
            return Ok(session.clone());
        }
        let session: Arc<dyn Access> = match account.provider {
            Provider::Icloud => {
                let password = load_secret(self.secrets.as_ref(), &account.id);
                let password = password.map_err(RemoteError::Failed)?;
                let password = password.ok_or(RemoteError::SignedOut)?;
                Arc::new(BasicAccess::new(&account.label, &password))
            }
            provider => {
                let missing = "This build cannot sign in to this service.";
                let app = oauth_app(provider).ok_or(RemoteError::Failed(missing.into()))?;
                let (secrets, http) = (self.secrets.clone(), self.http.clone());
                Arc::new(OAuthSession::new(app, &account.id, secrets, http))
            }
        };
        sessions.insert(account.id.clone(), session.clone());
        Ok(session)
    }

    pub(crate) fn calendars(&self, account: &Account) -> Result<Vec<RemoteCalendar>, RemoteError> {
        let (http, session) = (self.http.clone(), self.session(account)?);
        match account.provider {
            Provider::Google => google::calendars(&Api::new(http, session)),
            Provider::Microsoft => microsoft::calendars(&Api::new(http, session)),
            Provider::Icloud => caldav::calendars(http, session, ICLOUD),
        }
    }

    /// The account's calendars as they are now. Links keep the right to write that this finds.
    pub(crate) fn calendars_now(
        &self,
        connection: &Connection,
        account_id: &str,
    ) -> AppResult<Vec<RemoteCalendar>> {
        let accounts = store::accounts(connection)?;
        let account = accounts.iter().find(|account| account.id == account_id);
        let found = self.calendars(account.ok_or("This account is not signed in.")?)?;
        for calendar in &found {
            store::set_writable(connection, account_id, &calendar.id, calendar.writable)?;
        }
        Ok(found)
    }

    /// Opens a linked calendar for a round.
    pub(crate) fn open(
        &self,
        connection: &Connection,
        calendar: &Calendar,
    ) -> Result<Box<dyn Remote>, RemoteError> {
        let accounts = store::accounts(connection).map_err(RemoteError::Failed)?;
        let account = accounts.iter().find(|a| a.id == calendar.account_id);
        let account = account.ok_or(RemoteError::SignedOut)?;
        let (http, session) = (self.http.clone(), self.session(account)?);
        let (id, first) = (&calendar.remote_id, since());
        let since = first.to_rfc3339_opts(SecondsFormat::Secs, true);
        Ok(match account.provider {
            Provider::Google => Box::new(GoogleCalendar::new(Api::new(http, session), id, &since)),
            Provider::Microsoft => Box::new(MicrosoftCalendar {
                api: Api::new(http, session),
                calendar: id.clone(),
                since,
            }),
            Provider::Icloud => Box::new(CalDavCalendar::new(http, session, id, first)?),
        })
    }
}
