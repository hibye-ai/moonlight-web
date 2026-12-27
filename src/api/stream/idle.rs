//! A stream's input lifetime is independent of the user's login lifetime.
//! Only the server's own streamer can report input. Pongs and media never do.
use std::{future::pending, time::Duration};

use actix_ws::Session;
use common::{
    api_bindings::{StreamIdleState, StreamServerMessage},
    ipc::ACTIVITY_INTERVAL,
};
use tokio::{
    sync::watch,
    time::{Instant, sleep, timeout},
};

use super::send_ws_message;

const WARNING_LEAD: Duration = Duration::from_secs(60);

pub(super) struct Activity {
    last: watch::Sender<Option<Instant>>,
    enabled: bool,
}

pub(super) fn channel(limit: Duration) -> (Activity, Timer) {
    let (sender, receiver) = watch::channel(None);
    (
        Activity {
            last: sender,
            enabled: !limit.is_zero(),
        },
        Timer {
            last: receiver,
            limit,
            warned: false,
        },
    )
}

impl Activity {
    pub(super) fn connected(&self) {
        // A transport renegotiation cannot start a fresh grace period.
        if self.enabled && self.last.borrow().is_none() {
            self.last.send_replace(Some(Instant::now()));
        }
    }

    pub(super) fn input(&self) {
        if self.enabled && self.last.borrow().is_some() {
            // The child coalesces inputs. Allow a full interval for a final
            // input just before its next report would have been due.
            self.last
                .send_replace(Some(Instant::now() + ACTIVITY_INTERVAL));
        }
    }
}

pub(super) struct Timer {
    last: watch::Receiver<Option<Instant>>,
    limit: Duration,
    warned: bool,
}

impl Timer {
    async fn next(&mut self) -> StreamIdleState {
        loop {
            let last = *self.last.borrow_and_update();
            if let Some(last) = last {
                let remaining = last
                    .checked_add(self.limit)
                    .map_or(Duration::MAX, |deadline| {
                        deadline.saturating_duration_since(Instant::now())
                    });
                if remaining.is_zero() {
                    return StreamIdleState::Disconnected;
                }
                let warn = self.limit >= WARNING_LEAD * 2 && remaining <= WARNING_LEAD;
                if self.warned != warn {
                    self.warned = warn;
                    return if warn {
                        StreamIdleState::Warning
                    } else {
                        StreamIdleState::Resumed
                    };
                }
                let wait = if self.limit >= WARNING_LEAD * 2 && !warn {
                    remaining - WARNING_LEAD
                } else {
                    remaining
                };
                tokio::select! {
                    _ = sleep(wait) => continue,
                    result = self.last.changed() => if result.is_ok() { continue; },
                }
            } else if self.last.changed().await.is_ok() {
                continue;
            }
            // A dropped producer is handled by the control loop's own teardown.
            pending::<()>().await;
        }
    }

    pub(super) async fn supervise(mut self, mut session: Session) {
        loop {
            let state = self.next().await;
            let expired = matches!(state, StreamIdleState::Disconnected);
            // Never let a slow browser hold the child or the host lock indefinitely.
            let _ = timeout(
                Duration::from_millis(250),
                send_ws_message(&mut session, StreamServerMessage::StreamIdle(state)),
            )
            .await;
            if expired {
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use common::config::WebServerConfig;
    use tokio::time::advance;

    fn setup(seconds: u64) -> (Activity, Timer) {
        channel(Duration::from_secs(seconds))
    }

    #[test]
    fn existing_config_gets_the_stream_default_without_changing_login() {
        let mut json = serde_json::to_value(WebServerConfig::default()).expect("encode defaults");
        json.as_object_mut()
            .expect("config object")
            .remove("stream_idle_timeout_seconds");
        json["disconnected_app_timeout_seconds"] = 5.into();
        let config: WebServerConfig = serde_json::from_value(json).expect("load previous config");
        assert_eq!(config.stream_idle_timeout_seconds, 3600);
        assert_eq!(config.session_idle_timeout_seconds, 1800);
    }

    #[tokio::test(start_paused = true)]
    async fn warning_retracts_on_input_and_renegotiation_cannot_extend_idle() {
        let (activity, mut timer) = setup(3600);
        activity.input();
        assert!(
            timeout(Duration::from_secs(7200), timer.next())
                .await
                .is_err()
        );
        let start = Instant::now();
        activity.connected();
        advance(Duration::from_secs(3500)).await;
        activity.connected();
        assert!(matches!(timer.next().await, StreamIdleState::Warning));
        assert_eq!(start.elapsed(), Duration::from_secs(3540));
        advance(Duration::from_secs(59)).await;
        activity.input();
        assert!(matches!(timer.next().await, StreamIdleState::Resumed));
        let resumed = Instant::now();
        assert!(matches!(timer.next().await, StreamIdleState::Warning));
        assert!(matches!(timer.next().await, StreamIdleState::Disconnected));
        assert_eq!(
            resumed.elapsed(),
            Duration::from_secs(3600) + ACTIVITY_INTERVAL
        );
    }

    #[tokio::test(start_paused = true)]
    async fn independent_streams_can_expire_or_disable_the_limit() {
        let (active, mut active_timer) = setup(30);
        let (idle, mut idle_timer) = setup(30);
        let (disabled, mut disabled_timer) = setup(0);
        for activity in [&active, &idle, &disabled] {
            activity.connected();
        }
        let keep_active = async {
            for _ in 0..4 {
                sleep(Duration::from_secs(10)).await;
                active.input();
            }
        };
        let expires = async {
            let started = Instant::now();
            assert!(matches!(
                idle_timer.next().await,
                StreamIdleState::Disconnected
            ));
            assert_eq!(started.elapsed(), Duration::from_secs(30));
        };
        let ((), (), result) = tokio::join!(
            keep_active,
            expires,
            timeout(Duration::from_secs(60), active_timer.next())
        );
        assert!(result.is_err());
        disabled.input();
        assert!(
            timeout(Duration::from_secs(86400), disabled_timer.next())
                .await
                .is_err()
        );
    }
}
