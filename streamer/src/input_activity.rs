//! Detect user input in the shared WebRTC/WebSocket path. This is local to a
//! transport and never exports keys, text, positions or controller values.
use std::time::Instant;

use common::ipc::ACTIVITY_INTERVAL;

use crate::transport::InboundPacket;

#[derive(Default)]
pub(super) struct InputActivity {
    last_report: Option<Instant>,
    position: Option<(i16, i16)>,
    pads: [Pad; InboundPacket::CONTROLLER_CHANNELS.len()],
}

#[derive(Default)]
struct Pad {
    buttons: u32,
    triggers: [u8; 2],
    axes: [i16; 4],
}

impl Pad {
    // Compare to the last meaningful sample. This filters small changes at rest
    // while still recognizing slow deliberate motion and button releases.
    fn changed(&mut self, next: Self) -> bool {
        if self.buttons == next.buttons
            && self
                .triggers
                .iter()
                .zip(next.triggers)
                .all(|(a, b)| a.abs_diff(b) < 8)
            && self
                .axes
                .iter()
                .zip(next.axes)
                .all(|(a, b)| a.abs_diff(b) < 2048)
        {
            return false;
        }
        *self = next;
        true
    }
}

impl InputActivity {
    pub(super) fn should_report(&mut self, packet: &InboundPacket) -> bool {
        if !self.changed(packet) {
            return false;
        }
        let now = Instant::now();
        if self
            .last_report
            .is_some_and(|last| now.duration_since(last) < ACTIVITY_INTERVAL)
        {
            return false;
        }
        self.last_report = Some(now);
        true
    }

    fn changed(&mut self, packet: &InboundPacket) -> bool {
        use InboundPacket::*;
        match packet {
            MouseMove { delta_x, delta_y } | HighResScroll { delta_x, delta_y } => {
                *delta_x != 0 || *delta_y != 0
            }
            Scroll { delta_x, delta_y } => *delta_x != 0 || *delta_y != 0,
            MousePosition { x, y, .. } => self.position.replace((*x, *y)) != Some((*x, *y)),
            MouseButton { .. } | Key { .. } | Touch { .. } => true,
            Text { text } => !text.is_empty(),
            ControllerConnected { id, .. } | ControllerDisconnected { id } => {
                if let Some(pad) = self.pads.get_mut(usize::from(*id)) {
                    *pad = Pad::default();
                }
                false
            }
            ControllerState {
                id,
                buttons,
                left_trigger,
                right_trigger,
                left_stick_x,
                left_stick_y,
                right_stick_x,
                right_stick_y,
            } => self.pads.get_mut(usize::from(*id)).is_some_and(|pad| {
                pad.changed(Pad {
                    buttons: buttons.bits(),
                    triggers: [*left_trigger, *right_trigger],
                    axes: [*left_stick_x, *left_stick_y, *right_stick_x, *right_stick_y],
                })
            }),
            General { .. } | Rtt { .. } | RequestVideoIdr => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use InboundPacket::*;
    use common::api_bindings::GeneralClientMessage;
    use moonlight_common::stream::control::{
        ControllerButtons, KeyAction, KeyFlags, KeyModifiers, MouseButton as Button,
        MouseButtonAction, TouchEventType,
    };

    #[test]
    fn shared_transport_decoder_distinguishes_rtt_from_mouse_motion() {
        use crate::transport::TransportChannel;
        use common::api_bindings::TransportChannelId;
        let decode = |channel, bytes: &[u8]| {
            InboundPacket::deserialize(TransportChannel(channel), bytes)
                .expect("valid client packet")
        };
        let mut input = InputActivity::default();
        assert!(!input.should_report(&decode(TransportChannelId::RTT, &[0, 1, 2])));
        assert!(!input.should_report(&decode(
            TransportChannelId::MOUSE_RELATIVE,
            &[0, 0, 0, 0, 0]
        )));
        assert!(input.should_report(&decode(
            TransportChannelId::MOUSE_RELATIVE,
            &[0, 1, 2, 3, 4]
        )));
    }

    #[test]
    fn telemetry_and_empty_packets_are_not_input() {
        let mut input = InputActivity::default();
        for packet in [
            Rtt { sequence_number: 1 },
            RequestVideoIdr,
            General {
                message: GeneralClientMessage::Stop,
            },
            MouseMove {
                delta_x: 0,
                delta_y: 0,
            },
            HighResScroll {
                delta_x: 0,
                delta_y: 0,
            },
            Scroll {
                delta_x: 0,
                delta_y: 0,
            },
            Text {
                text: String::new(),
            },
            ControllerDisconnected { id: 0 },
        ] {
            assert!(!input.should_report(&packet));
        }
    }

    #[test]
    fn remote_controls_renew_activity_but_only_one_signal_per_interval() {
        let mut input = InputActivity::default();
        for packet in [
            MouseMove {
                delta_x: 1,
                delta_y: 0,
            },
            HighResScroll {
                delta_x: 0,
                delta_y: 1,
            },
            Scroll {
                delta_x: -1,
                delta_y: 0,
            },
            MouseButton {
                action: MouseButtonAction::Press,
                button: Button::Left,
            },
            Text {
                text: "입력".into(),
            },
            Key {
                action: KeyAction::Down,
                modifiers: KeyModifiers::empty(),
                key: 42,
                flags: KeyFlags::empty(),
            },
            Touch {
                pointer_id: 1,
                x: 0.5,
                y: 0.6,
                pressure_or_distance: 0.,
                contact_area_major: 0.,
                contact_area_minor: 0.,
                rotation: None,
                event_type: TouchEventType::Down,
            },
        ] {
            assert!(input.should_report(&packet));
            assert!(!input.should_report(&packet));
            input.last_report = Some(Instant::now() - ACTIVITY_INTERVAL);
        }
        let absolute = MousePosition {
            x: 12,
            y: 24,
            reference_width: 640,
            reference_height: 480,
        };
        assert!(input.should_report(&absolute));
        input.last_report = None;
        assert!(!input.should_report(&absolute));
    }

    #[test]
    fn gamepad_repeats_and_stick_noise_even_on_multiple_pads_do_not_renew() {
        let mut input = InputActivity::default();
        let pad = |id, buttons, left_stick_x, right_trigger| ControllerState {
            id,
            buttons,
            left_trigger: 0,
            right_trigger,
            left_stick_x,
            left_stick_y: 0,
            right_stick_x: 0,
            right_stick_y: 0,
        };
        let none = ControllerButtons::empty();
        assert!(!input.changed(&pad(0, none, 0, 0)));
        assert!(!input.changed(&pad(0, none, -500, 3)));
        assert!(input.changed(&pad(0, ControllerButtons::A, 0, 0)));
        assert!(!input.changed(&pad(0, ControllerButtons::A, 0, 0)));
        assert!(input.changed(&pad(1, ControllerButtons::A, 0, 0)));
        assert!(input.changed(&pad(0, none, 0, 0)));
        assert!(input.changed(&pad(0, none, i16::MIN, 0)));
        assert!(!input.changed(&pad(0, none, i16::MIN + 50, 0)));
        assert!(input.changed(&pad(0, none, i16::MAX, 0)));
        assert!(input.changed(&pad(0, none, i16::MAX, 255)));
        assert!(!input.changed(&pad(16, ControllerButtons::A, 0, 0)));
        assert!(!input.changed(&ControllerDisconnected { id: 1 }));
        assert!(!input.changed(&pad(1, none, 0, 0)));
    }
}
