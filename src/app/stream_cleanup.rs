//! Quit an abandoned, web-launched app after its last stream disappears.
//! Sunshine's cancel is host-wide. All accounts and aliases paired to the same
//! server certificate therefore share one gate, independent of the login cookie.
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, Weak},
    time::Duration,
};

use common::api_bindings::StreamPermissions;
use moonlight_common::{ServerState, http::server_info::ServerInfoResponse};
use sha2::{Digest, Sha256};
use tokio::{
    sync::{OwnedRwLockReadGuard, RwLock, oneshot},
    time::{Instant, sleep_until, timeout},
};
use tracing::{info, warn};

use super::{
    App, AppError, AppRef,
    host::{AppId, Host, HostId},
    storage::{CredentialPin, StorageHost, StorageHostPairInfo},
    user::{AuthenticatedUser, UserId},
};

const HOST_TIMEOUT: Duration = Duration::from_secs(10);

type Fingerprint = [u8; 32];
fn fingerprint(cert: &pem::Pem) -> Fingerprint {
    Sha256::digest(cert.contents()).into()
}

#[derive(Default)]
pub(super) struct Registry(Mutex<HashMap<Fingerprint, Weak<Slot>>>);

impl Registry {
    // A normal host refresh can reveal that a game ended before the deadline.
    // Capture the pending generation before IO so a late response cannot erase
    // a new launch or a later disconnect of the same app.
    pub(super) fn pending(&self, pair: &StorageHostPairInfo) -> Option<PendingGame> {
        let slot = self
            .0
            .lock()
            .unwrap_or_else(|err| err.into_inner())
            .get(&fingerprint(&pair.server_certificate))?
            .upgrade()?;
        let game = {
            let tracking = slot.tracking.lock().unwrap_or_else(|err| err.into_inner());
            let current = tracking.as_ref()?;
            current.pending.as_ref()?;
            current.game.clone()
        };
        Some(PendingGame { slot, game })
    }

    pub(super) fn for_host(&self, pair: &StorageHostPairInfo) -> Arc<Slot> {
        let mut slots = self.0.lock().unwrap_or_else(|err| err.into_inner());
        slots.retain(|_, slot| slot.strong_count() > 0);
        let entry = slots
            .entry(fingerprint(&pair.server_certificate))
            .or_default();
        entry.upgrade().unwrap_or_else(|| {
            let slot = Arc::new(Slot::default());
            *entry = Arc::downgrade(&slot);
            slot
        })
    }
}

#[derive(Default)]
pub(super) struct Slot {
    // Readers cover startup through child reaping, including failed attempts.
    // Only the final expiry check and cancel need exclusive access.
    gate: Arc<RwLock<()>>,
    tracking: Mutex<Option<Tracking>>,
}

impl Slot {
    pub(super) async fn enter(&self) -> OwnedRwLockReadGuard<()> {
        self.gate.clone().read_owned().await
    }

    pub(super) fn forget(&self) {
        *self.tracking.lock().unwrap_or_else(|err| err.into_inner()) = None;
    }
}

#[derive(PartialEq, Eq)]
struct Game {
    host_uuid: [u8; 16],
    app_id: AppId,
    epoch: u64,
}

impl Game {
    fn matches(&self, info: &ServerInfoResponse) -> bool {
        info.paired
            && info.unique_id.as_bytes() == &self.host_uuid
            && info.current_game == self.app_id.0
            && info.state == ServerState::Busy
    }
}

pub(super) struct PendingGame {
    slot: Arc<Slot>,
    game: Arc<Game>,
}

impl PendingGame {
    pub(super) fn observe(self, info: &ServerInfoResponse) {
        if self.game.matches(info) {
            return;
        }
        let mut tracking = self
            .slot
            .tracking
            .lock()
            .unwrap_or_else(|err| err.into_inner());
        if tracking
            .as_ref()
            .is_some_and(|t| t.pending.is_some() && Arc::ptr_eq(&t.game, &self.game))
        {
            *tracking = None;
        }
    }
}

struct Tracking {
    // Each fresh launch has a distinct identity, even for the same game.
    game: Arc<Game>,
    connected: usize,
    // Dropping the sender retires the old timer immediately on reconnection.
    pending: Option<oneshot::Sender<()>>,
}

// No session token, password, pairing key or live user handle in the timer.
struct Target {
    app: AppRef,
    pin: CredentialPin,
    user_id: UserId,
    permissions: StreamPermissions,
    host_id: HostId,
    owner: Option<UserId>,
    address: String,
    port: u16,
    server: Fingerprint,
    client: Fingerprint,
    client_id: String,
    app_id: AppId,
    delay: Duration,
}

pub(crate) struct StreamTarget {
    pub address: String,
    pub port: u16,
    pub pair: StorageHostPairInfo,
    pub lease: Option<Lease>,
}

impl StreamTarget {
    pub(super) async fn new(
        app: AppRef,
        host: StorageHost,
        user: &mut AuthenticatedUser,
        app_id: AppId,
        permissions: &StreamPermissions,
    ) -> Result<Self, AppError> {
        let pair = host.pair_info.ok_or(AppError::HostNotPaired)?;
        let inner = app.access()?;
        let delay = Duration::from_secs(inner.config.web_server.disconnected_app_timeout_seconds);
        let lease = if delay.is_zero() {
            None
        } else {
            let account = user.storage_user().await?;
            let slot = inner.stream_cleanup.for_host(&pair);
            let target = Target {
                app,
                pin: user.pin.unwrap_or_else(|| {
                    CredentialPin::new(account.credential_version, inner.storage.identity_epoch())
                }),
                user_id: user.id(),
                permissions: permissions.clone(),
                host_id: host.id,
                owner: host.owner,
                address: host.address.clone(),
                port: host.http_port,
                server: fingerprint(&pair.server_certificate),
                client: fingerprint(&pair.client_certificate),
                client_id: account.client_unique_id.clone(),
                app_id,
                delay,
            };
            Some(Lease {
                _guard: slot.enter().await,
                slot,
                target: Some(target),
                game: None,
                intentional: false,
            })
        };
        Ok(Self {
            address: host.address,
            port: host.http_port,
            pair,
            lease,
        })
    }
}

pub(crate) struct Lease {
    _guard: OwnedRwLockReadGuard<()>,
    slot: Arc<Slot>,
    target: Option<Target>,
    game: Option<Arc<Game>>,
    intentional: bool,
}

impl Lease {
    /// Only a successful connection reported by the streamer can arm cleanup.
    pub(crate) fn connected(&mut self, host_uuid: [u8; 16], previous_game: u32) {
        let Some(target) = &self.target else { return };
        if self.game.is_some() {
            return;
        }
        let game = Game {
            host_uuid,
            app_id: target.app_id,
            epoch: target.pin.epoch,
        };
        let mut tracking = self
            .slot
            .tracking
            .lock()
            .unwrap_or_else(|err| err.into_inner());
        if target.app_id.0 == 0 || host_uuid == [0; 16] {
            *tracking = None;
            return;
        }
        if previous_game == 0 {
            *tracking = Some(Tracking {
                game: Arc::new(game),
                connected: 1,
                pending: None,
            });
        } else if let Some(current) = tracking.as_mut()
            && previous_game == game.app_id.0
            && *current.game == game
        {
            if current.pending.take().is_some() {
                // Invalidate observations taken before this reconnect as well.
                current.game = Arc::new(game);
            }
            current.connected += 1;
        } else {
            // Resuming somebody else's app does not transfer quit ownership.
            *tracking = None;
        }
        self.game = tracking.as_ref().map(|current| current.game.clone());
    }

    pub(crate) fn intentional_exit(&mut self) {
        self.intentional = true;
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        let (Some(game), Some(target)) = (self.game.take(), self.target.take()) else {
            return;
        };
        let mut tracking = self
            .slot
            .tracking
            .lock()
            .unwrap_or_else(|err| err.into_inner());
        let Some(current) = tracking.as_mut() else {
            return;
        };
        if !Arc::ptr_eq(&current.game, &game) {
            return;
        }
        current.connected -= 1;
        if current.connected != 0 {
            return;
        }
        if self.intentional {
            *tracking = None;
            return;
        }
        let (Some(deadline), Ok(runtime)) = (
            Instant::now().checked_add(target.delay),
            tokio::runtime::Handle::try_current(),
        ) else {
            *tracking = None;
            return;
        };
        let (cancel, mut cancelled) = oneshot::channel();
        current.pending = Some(cancel);
        let slot = self.slot.clone();
        runtime.spawn(async move {
            let _exclusive = tokio::select! {
                biased;
                _ = &mut cancelled => return,
                guard = async { sleep_until(deadline).await; slot.gate.write().await } => guard,
            };
            // Both branches can become ready during lock handoff. Check once
            // more before consuming the ticket; a later timer may own this slot.
            if cancelled.try_recv() != Err(oneshot::error::TryRecvError::Empty) {
                return;
            }
            slot.forget();
            match timeout(HOST_TIMEOUT, target.expire(&game)).await {
                Ok(Ok(true)) => info!(
                    host_id = target.host_id.0,
                    app_id = game.app_id.0,
                    "Closed disconnected app"
                ),
                Ok(Ok(false)) => {}
                _ => warn!(
                    host_id = target.host_id.0,
                    app_id = game.app_id.0,
                    "Disconnected app cleanup could not be confirmed"
                ),
            }
        });
    }
}

impl Target {
    async fn authorized_host(&self, app: &App) -> Result<StorageHost, AppError> {
        let mut user = app.user_by_id(self.user_id).await?;
        let account = user.storage_user().await?;
        let host = app.inner.storage.get_host(self.host_id).await?;
        let pair = host.pair_info.as_ref().ok_or(AppError::HostNotPaired)?;
        if self.pin
            != CredentialPin::new(
                account.credential_version,
                app.inner.storage.identity_epoch(),
            )
            || account.client_unique_id != self.client_id
            || user.role().await?.permissions().await? != self.permissions
            || host.owner != self.owner
            || host.owner.is_some_and(|id| id != self.user_id)
            || host.address != self.address
            || host.http_port != self.port
            || fingerprint(&pair.client_certificate) != self.client
            || fingerprint(&pair.server_certificate) != self.server
        {
            return Err(AppError::Forbidden);
        }
        Ok(host)
    }

    async fn expire(&self, game: &Game) -> Result<bool, AppError> {
        let app = App {
            inner: self.app.inner.upgrade().ok_or(AppError::AppDestroyed)?,
        };
        // Never wait for a restore while holding the per-host writer. Startup
        // acquires these locks in the opposite order.
        let Ok(_scope) = app.inner.maintenance.try_read() else {
            return Ok(false);
        };
        let host = self.authorized_host(&app).await?;
        // A fresh paired client fetches authenticated serverinfo via set_identity.
        let client = Host::client(host, self.client_id.clone()).await?;
        let info = client.server_info().await?;
        if !game.matches(&info) {
            return Ok(false);
        }
        // The network round trip may have raced a revocation or a re-pair.
        self.authorized_host(&app).await?;
        Ok(client.cancel().await?)
    }
}

#[cfg(test)]
#[path = "stream_cleanup_tests.rs"]
mod tests;
