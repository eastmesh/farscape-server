//! Sensor readings in Cayenne LPP, as MeshCore nodes report telemetry: each reading is a channel byte, a type byte
//! and a big-endian value whose size and scale the type sets.

/// How one LPP type is read: its name, how many bytes it takes, and how its value is shown.
struct Sensor {
    code: u8,
    name: &'static str,
    size: usize,
    show: fn(&[u8]) -> String,
}

/// A big-endian unsigned value.
fn unsigned(b: &[u8]) -> u32 {
    b.iter().fold(0, |acc, &x| (acc << 8) | u32::from(x))
}

/// A big-endian two's-complement value of however many bytes.
fn signed(b: &[u8]) -> i32 {
    let shift = 32 - 8 * b.len() as u32;
    ((unsigned(b) << shift) as i32) >> shift
}

fn scaled(b: &[u8], divisor: f32) -> f32 {
    signed(b) as f32 / divisor
}

/// Three signed axes of two bytes each.
fn axes(b: &[u8], divisor: f32, decimals: usize, unit: &str) -> String {
    let v: Vec<String> = b.chunks(2).map(|axis| format!("{:.*}", decimals, scaled(axis, divisor))).collect();
    format!("{} {unit}", v.join(", "))
}

const SENSORS: &[Sensor] = &[
    Sensor { code: 0, name: "Digital in", size: 1, show: |b| unsigned(b).to_string() },
    Sensor { code: 1, name: "Digital out", size: 1, show: |b| unsigned(b).to_string() },
    Sensor { code: 2, name: "Analogue in", size: 2, show: |b| format!("{:.2}", scaled(b, 100.0)) },
    Sensor { code: 3, name: "Analogue out", size: 2, show: |b| format!("{:.2}", scaled(b, 100.0)) },
    Sensor { code: 100, name: "Generic", size: 4, show: |b| unsigned(b).to_string() },
    Sensor { code: 101, name: "Illuminance", size: 2, show: |b| format!("{} lux", unsigned(b)) },
    Sensor { code: 102, name: "Presence", size: 1, show: |b| unsigned(b).to_string() },
    Sensor { code: 103, name: "Temperature", size: 2, show: |b| format!("{:.1} °C", scaled(b, 10.0)) },
    Sensor { code: 104, name: "Humidity", size: 1, show: |b| format!("{:.1} %", unsigned(b) as f32 / 2.0) },
    Sensor { code: 113, name: "Accelerometer", size: 6, show: |b| axes(b, 1000.0, 3, "G") },
    Sensor { code: 115, name: "Pressure", size: 2, show: |b| format!("{:.1} hPa", unsigned(b) as f32 / 10.0) },
    Sensor { code: 116, name: "Voltage", size: 2, show: |b| format!("{:.2} V", scaled(b, 100.0)) },
    Sensor { code: 117, name: "Current", size: 2, show: |b| format!("{:.3} A", scaled(b, 1000.0)) },
    Sensor { code: 118, name: "Frequency", size: 4, show: |b| format!("{} Hz", unsigned(b)) },
    Sensor { code: 120, name: "Percentage", size: 1, show: |b| format!("{} %", unsigned(b)) },
    Sensor { code: 121, name: "Altitude", size: 2, show: |b| format!("{} m", signed(b)) },
    Sensor { code: 125, name: "Concentration", size: 2, show: |b| format!("{} ppm", unsigned(b)) },
    Sensor { code: 128, name: "Power", size: 2, show: |b| format!("{} W", unsigned(b)) },
    Sensor { code: 130, name: "Distance", size: 4, show: |b| format!("{:.3} m", unsigned(b) as f32 / 1000.0) },
    Sensor { code: 131, name: "Energy", size: 4, show: |b| format!("{:.3} kWh", unsigned(b) as f32 / 1000.0) },
    Sensor { code: 132, name: "Direction", size: 2, show: |b| format!("{}°", unsigned(b)) },
    Sensor { code: 133, name: "Time", size: 4, show: |b| crate::util::fmt_time(u64::from(unsigned(b))) },
    Sensor { code: 134, name: "Gyrometer", size: 6, show: |b| axes(b, 100.0, 2, "°/s") },
    Sensor { code: 135, name: "Colour", size: 3, show: |b| format!("#{}", crate::util::hex(b)) },
    Sensor {
        code: 136,
        name: "GPS",
        size: 9,
        show: |b| format!("{:.4}, {:.4}, {:.2} m", scaled(&b[0..3], 1e4), scaled(&b[3..6], 1e4), scaled(&b[6..9], 100.0)),
    },
    Sensor { code: 142, name: "Switch", size: 1, show: |b| unsigned(b).to_string() },
];

/// The readings as (label, value) lines for display, such as ("Voltage [ch 1]", "4.10 V"). Reading stops at the
/// first type it doesn't know, since its size is unknown too, or at a zero channel and type (padding).
pub fn readings(data: &[u8]) -> Vec<(String, String)> {
    let mut lines = Vec::new();
    let mut rest = data;
    while let [channel, code, tail @ ..] = rest {
        if (*channel, *code) == (0, 0) {
            break;
        }
        let Some(sensor) = SENSORS.iter().find(|s| s.code == *code) else { break };
        let Some(value) = tail.get(..sensor.size) else { break };
        lines.push((format!("{} [ch {channel}]", sensor.name), (sensor.show)(value)));
        rest = &tail[sensor.size..];
    }
    lines
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn readings_are_scaled_and_labelled() {
        let lines = readings(&[1, 116, 0x01, 0x9A, 1, 103, 0xFF, 0x38, 2, 104, 101]);
        assert_eq!(lines, [
            ("Voltage [ch 1]".to_string(), "4.10 V".to_string()),
            ("Temperature [ch 1]".into(), "-20.0 °C".into()),
            ("Humidity [ch 2]".into(), "50.5 %".into()),
        ]);
    }

    #[test]
    fn multi_byte_and_multi_axis_values() {
        let gps = readings(&[3, 136, 0x07, 0xD7, 0xD0,0xFF, 0xFB, 0x50, 0x00, 0x27, 0x10]);
        assert_eq!(gps[0].1, "51.4000, -0.1200, 100.00 m");
        let accel = readings(&[4, 113, 0x03, 0xE8, 0xFC, 0x18, 0x00, 0x00]);
        assert_eq!(accel[0].1, "1.000, -1.000, 0.000 G");
        assert_eq!(readings(&[5, 135, 0xFF, 0x80, 0x00])[0].1, "#ff8000");
    }

    #[test]
    fn reading_stops_at_padding_unknown_types_and_short_values() {
        assert_eq!(readings(&[1, 116, 0x01, 0x9A, 0, 0, 1, 116, 0, 1]).len(), 1);
        assert_eq!(readings(&[1, 250, 0, 0, 1, 116, 0, 1]).len(), 0);
        assert_eq!(readings(&[1, 116, 0x01]).len(), 0);
        assert!(readings(&[]).is_empty());
    }
}
