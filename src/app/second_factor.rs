//! Optional authenticator-app verification. A pending setup is local to one
//! login session. Only the storage writer can enable, consume or remove a factor.
use std::{
    collections::HashMap,
    fmt,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use openssl::{memcmp, rand::rand_bytes};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use totp_rs::{Builder, Secret, Totp};
use zeroize::{ZeroizeOnDrop, Zeroizing};

use super::{
    App, AppError,
    auth::{SessionToken, UserAuth},
    storage::CredentialPin,
    user::{AuthenticatedUser, UserId},
};

const SETUP_TTL: Duration = Duration::from_secs(300);
const MAX_PENDING: usize = 128;
const RECOVERY_COUNT: usize = 8;

#[derive(Clone, Serialize, Deserialize)]
pub(crate) enum SecondFactor {
    Totp(Authenticator),
    // Admin downloads contain this marker, never a usable factor or a code hash.
    LocalOnly,
}

impl fmt::Debug for SecondFactor {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SecondFactor([redacted])")
    }
}

impl SecondFactor {
    pub(super) fn recovery_count(&self) -> usize {
        match self {
            Self::Totp(state) => state.recovery.len(),
            Self::LocalOnly => 0,
        }
    }
}

#[derive(Clone, Serialize, Deserialize, ZeroizeOnDrop)]
pub(crate) struct Authenticator {
    secret: [u8; 20],
    last_step: Option<u64>,
    recovery: Vec<[u8; 32]>,
}

impl Authenticator {
    fn totp(&self, account: &str) -> Result<Totp, AppError> {
        Builder::new()
            .with_secret(Secret::new_stack(self.secret))
            .with_account_name(
                account
                    .replace(':', "-")
                    .chars()
                    .take(64)
                    .collect::<String>(),
            )
            .with_issuer(Some("Moonlight Web"))
            .with_skew(1)
            .build()
            .map_err(|_| AppError::BadRequest)
    }

    fn generate(account: &str) -> Result<(Self, Setup), AppError> {
        let mut state = Self {
            secret: [0; 20],
            last_step: None,
            recovery: Vec::new(),
        };
        rand_bytes(&mut state.secret)?;
        let totp = state.totp(account)?;
        let mut setup = Setup {
            secret: totp.secret().to_base32(),
            qr: totp.to_qr_base64().map_err(|_| AppError::BadRequest)?,
            recovery_codes: Vec::new(),
            setup_id: SessionToken::new()?.fingerprint(),
        };
        for _ in 0..RECOVERY_COUNT {
            let mut bytes = Zeroizing::new([0_u8; 16]);
            rand_bytes(&mut *bytes)?;
            state.recovery.push(Sha256::digest(bytes.as_slice()).into());
            setup.recovery_codes.push(
                bytes
                    .chunks(4)
                    .map(hex::encode)
                    .collect::<Vec<_>>()
                    .join("-"),
            );
        }
        Ok((state, setup))
    }

    // Called on a private candidate snapshot, under the writer's transaction.
    // No login is issued until both the consumed counter/code and file commit succeed.
    fn consume(&mut self, code: &str, allow_recovery: bool) -> Result<(), AppError> {
        if code.len() == 6 && code.bytes().all(|c| c.is_ascii_digit()) {
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|_| AppError::StorageUnavailable)?
                .as_secs();
            let step = self
                .totp("account")?
                .check(code, now)
                .ok_or(AppError::CredentialsWrong)?;
            if self.last_step.is_some_and(|last| step <= last) {
                return Err(AppError::CredentialsWrong);
            }
            self.last_step = Some(step);
            return Ok(());
        }
        if allow_recovery && matches!(code.len(), 32 | 35) {
            let normalized = Zeroizing::new(code.replace('-', ""));
            let mut bytes = Zeroizing::new([0_u8; 16]);
            hex::decode_to_slice(normalized.as_bytes(), &mut *bytes)
                .map_err(|_| AppError::CredentialsWrong)?;
            let digest = Sha256::digest(bytes.as_slice());
            if let Some(i) = self
                .recovery
                .iter()
                .position(|stored| memcmp::eq(stored, &digest))
            {
                self.recovery.swap_remove(i);
                return Ok(());
            }
        }
        Err(AppError::CredentialsWrong)
    }
}

pub(crate) enum FactorChange {
    Enable {
        session: SessionToken,
        state: Authenticator,
        code: Zeroizing<String>,
        deadline: Instant,
    },
    Disable {
        session: SessionToken,
        code: Zeroizing<String>,
    },
    Verify(Zeroizing<String>),
}

impl FactorChange {
    pub(super) fn session(&self) -> Option<SessionToken> {
        match self {
            Self::Enable { session, .. } | Self::Disable { session, .. } => Some(*session),
            Self::Verify(_) => None,
        }
    }

    pub(super) fn apply(self, factor: &mut Option<SecondFactor>) -> Result<(), AppError> {
        match self {
            Self::Enable {
                mut state,
                code,
                deadline,
                ..
            } if factor.is_none() && Instant::now() < deadline => {
                state.consume(&code, false)?;
                *factor = Some(SecondFactor::Totp(state));
            }
            Self::Disable { code, .. } => {
                let Some(SecondFactor::Totp(state)) = factor else {
                    return Err(AppError::CredentialsWrong);
                };
                state.consume(&code, true)?;
                *factor = None;
            }
            Self::Verify(code) => {
                let Some(SecondFactor::Totp(state)) = factor else {
                    return Err(AppError::CredentialsWrong);
                };
                state.consume(&code, true)?;
            }
            _ => return Err(AppError::CredentialsWrong),
        }
        Ok(())
    }
}

#[derive(Serialize, ZeroizeOnDrop)]
pub(crate) struct Setup {
    secret: String,
    qr: String,
    recovery_codes: Vec<String>,
    setup_id: String,
}

pub(super) struct Pending {
    session: SessionToken,
    pin: CredentialPin,
    setup_id: String,
    state: Authenticator,
    deadline: Instant,
    expiration: tokio::task::JoinHandle<()>,
}

impl Drop for Pending {
    fn drop(&mut self) {
        // Cancelling/replacing a setup must not leave its five-minute timer behind.
        self.expiration.abort();
    }
}

pub(super) type PendingSetups = tokio::sync::Mutex<HashMap<UserId, Pending>>;

impl App {
    /// None means a correct password needs a second factor. This is not a login.
    pub(crate) async fn login_session(
        &self,
        user: &mut AuthenticatedUser,
        secure: bool,
        code: Option<String>,
    ) -> Result<Option<SessionToken>, AppError> {
        let pin = user.pin.ok_or(AppError::CredentialsWrong)?;
        if user.storage_user().await?.recovery_codes_left.is_some() {
            if !secure {
                return Err(AppError::CredentialsWrong);
            }
            let Some(code) = code else { return Ok(None) };
            self.inner
                .storage
                .change_factor(user.id(), pin, FactorChange::Verify(Zeroizing::new(code)))
                .await?;
        }
        // A concurrent rotation or restore invalidates the credential pin here.
        user.issue_session(self.config().web_server.session_cookie_expiration)
            .await
            .map(Some)
    }

    async fn verify_current_password(
        &self,
        user: &mut AuthenticatedUser,
        password: String,
    ) -> Result<CredentialPin, AppError> {
        let username = user.storage_user().await?.name.clone();
        let current = self
            .user_by_auth(UserAuth::UserPassword { username, password })
            .await?;
        if current.id() != user.id() || current.pin != user.pin {
            return Err(AppError::CredentialsWrong);
        }
        current.pin.ok_or(AppError::CredentialsWrong)
    }

    pub(crate) async fn begin_setup(
        &self,
        session: SessionToken,
        user: &mut AuthenticatedUser,
        password: String,
    ) -> Result<Setup, AppError> {
        let pin = self.verify_current_password(user, password).await?;
        let account = user.storage_user().await?;
        if account.recovery_codes_left.is_some() || user.is_default_user().await? {
            return Err(AppError::Forbidden);
        }
        let name = account.name.clone();
        let (state, setup) = tokio::task::spawn_blocking(move || Authenticator::generate(&name))
            .await
            .map_err(|_| AppError::StorageUnavailable)??;
        let mut pending = self.inner.pending_setups.lock().await;
        let id = user.id();
        if pending.len() >= MAX_PENDING && !pending.contains_key(&id) {
            return Err(AppError::StorageUnavailable);
        }
        let deadline = Instant::now() + SETUP_TTL;
        let app = Arc::downgrade(&self.inner);
        let expiration = tokio::spawn(async move {
            tokio::time::sleep_until(deadline.into()).await;
            if let Some(app) = app.upgrade() {
                app.pending_setups
                    .lock()
                    .await
                    .retain(|_, p| p.deadline > Instant::now());
            }
        });
        pending.insert(
            id,
            Pending {
                session,
                pin,
                setup_id: setup.setup_id.clone(),
                state,
                deadline,
                expiration,
            },
        );
        Ok(setup)
    }

    pub(crate) async fn cancel_setup(&self, session: SessionToken, setup_id: Option<&str>) {
        self.inner
            .pending_setups
            .lock()
            .await
            .retain(|_, p| p.session != session || setup_id.is_some_and(|id| p.setup_id != id));
    }

    pub(crate) async fn confirm_setup(
        &self,
        session: SessionToken,
        user: &AuthenticatedUser,
        setup_id: &str,
        code: String,
    ) -> Result<(), AppError> {
        let change = {
            let pending = self.inner.pending_setups.lock().await;
            let setup = pending
                .get(&user.id())
                .filter(|p| {
                    p.session == session
                        && p.setup_id == setup_id
                        && Some(p.pin) == user.pin
                        && Instant::now() < p.deadline
                })
                .ok_or(AppError::BadRequest)?;
            FactorChange::Enable {
                session,
                state: setup.state.clone(),
                code: Zeroizing::new(code),
                deadline: setup.deadline,
            }
        };
        self.inner
            .storage
            .change_factor(user.id(), user.pin.ok_or(AppError::Unauthorized)?, change)
            .await?;
        self.cancel_setup(session, Some(setup_id)).await;
        Ok(())
    }

    pub(crate) async fn disable_factor(
        &self,
        session: SessionToken,
        user: &mut AuthenticatedUser,
        password: String,
        code: String,
    ) -> Result<(), AppError> {
        let pin = self.verify_current_password(user, password).await?;
        self.inner
            .storage
            .change_factor(
                user.id(),
                pin,
                FactorChange::Disable {
                    session,
                    code: Zeroizing::new(code),
                },
            )
            .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expired_setup_is_not_committed_even_if_its_code_is_valid() {
        let (state, _) = Authenticator::generate("fixture").expect("enroll test account");
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("fixture clock")
            .as_secs();
        let code = state
            .totp("fixture")
            .expect("authenticator")
            .generate(now)
            .to_string();
        let change = FactorChange::Enable {
            session: SessionToken::new().expect("test session"),
            state,
            code: Zeroizing::new(code),
            deadline: Instant::now(),
        };
        let mut factor = None;
        assert!(change.apply(&mut factor).is_err());
        assert!(factor.is_none());
    }
}
