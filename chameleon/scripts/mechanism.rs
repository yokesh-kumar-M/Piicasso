//! Offline renderer for the PIICASSO landing page. From a staging directory run the
//! compiled binary with the path to ffmpeg. Add --proof for stills only.
use std::{
    f32::consts::{FRAC_PI_2, PI, TAU},
    io::Write,
    process::{Command, Stdio},
};
const SIZE: usize = 960;
const LAST: usize = 179;
type Rgb = [f32; 3];

const BRASS: Rgb = [244., 191., 116.];
const NICKEL: Rgb = [220., 216., 207.];
const GRAPHITE: Rgb = [59., 59., 61.];

#[derive(Clone, Copy)]
struct Ring {
    outer: f32,
    bore: f32,
    front: f32,
    depth: f32,
    travel: f32,
    metal: Rgb,
    flutes: f32,
}
const fn ring(
    outer: f32,
    bore: f32,
    front: f32,
    depth: f32,
    travel: f32,
    metal: Rgb,
    flutes: f32,
) -> Ring {
    Ring {
        outer,
        bore,
        front,
        depth,
        travel,
        metal,
        flutes,
    }
}
// The press-fit shoulders overlap in radius, never in depth. Each component
// has its own axial travel and stays in the same order throughout the shot.
const STACK: [Ring; 10] = [
    ring(0.29, 0., 0.425, 0.06, 1.12, NICKEL, 0.),
    ring(0.334, 0.145, 0.365, 0.112, 1.08, NICKEL, 112.),
    ring(0.458, 0.198, 0.253, 0.094, 0.78, GRAPHITE, 0.),
    ring(0.496, 0.365, 0.159, 0.035, 0.52, BRASS, 0.),
    ring(0.87, 0.298, 0.124, 0.106, 0.19, GRAPHITE, 0.),
    ring(0.904, 0.68, 0.018, 0.044, -0.03, BRASS, 0.),
    ring(0.954, 0.45, -0.026, 0.119, -0.35, NICKEL, 152.),
    ring(0.973, 0.54, -0.145, 0.045, -0.45, GRAPHITE, 0.),
    ring(0.984, 0.45, -0.190, 0.024, -0.76, BRASS, 0.),
    ring(1., 0., -0.214, 0.26, -0.84, GRAPHITE, 0.),
];

fn smooth(t: f32) -> f32 {
    let x = t.clamp(0., 1.);
    x * x * (3. - 2. * x)
}
fn light(x: f32) -> f32 {
    1. / (1. + x * x)
}
fn finish(color: Rgb, l: f32) -> Rgb {
    color.map(|channel| {
        let v = channel * l;
        if v < 208. {
            v
        } else {
            255. - 47. / (1. + (v - 208.) / 47.)
        }
    })
}

// Numerals engraved on the rotating scale. Rounded strokes use coordinates
// local to each index so they rotate with the dial, including in reverse.
fn numeral(n: i32, x: f32, y: f32) -> bool {
    if x.abs() > 0.39 || y.abs() > 0.61 {
        return false;
    }
    let oval = |a: f32, b: f32| ((a / 0.313).powi(2) + (b / 0.5).powi(2) - 1.).abs() < 0.245;
    let line = |a: f32, b: f32, c: f32, d: f32| {
        let (u, v) = (c - a, d - b);
        let t = (((x - a) * u + (y - b) * v) / (u * u + v * v)).clamp(0., 1.);
        (x - a - t * u).powi(2) + (y - b - t * v).powi(2) < 0.0028
    };
    match n {
        0 => oval(x, y),
        1 => line(-0.22, -0.34, 0., -0.5) || line(0., -0.5, 0., 0.5) || line(-0.22, 0.5, 0.23, 0.5),
        2 => {
            (y < -0.22 && ((x * x + (y + 0.22).powi(2)).sqrt() - 0.289).abs() < 0.052)
                || line(0.29, -0.22, -0.29, 0.5)
                || line(-0.29, 0.5, 0.31, 0.5)
        }
        3 => {
            ((x > 0. || x > -0.23 && y.abs() > 0.32)
                && ((x * x + (y.abs() - 0.254).powi(2)).sqrt() - 0.254).abs() < 0.055)
                || line(-0.1, 0., 0., 0.)
        }
        4 => {
            line(0.17, -0.5, 0.17, 0.5)
                || line(0.17, -0.5, -0.31, 0.19)
                || line(-0.31, 0.19, 0.31, 0.19)
        }
        5 => {
            line(0.26, -0.5, -0.22, -0.5)
                || line(-0.22, -0.5, -0.26, -0.02)
                || ((x > -0.22 || y > 0.35)
                    && ((x * x + (y - 0.19).powi(2)).sqrt() - 0.31).abs() < 0.052)
        }
        6 | 9 => {
            let dir = if n == 6 { 1. } else { -1. };
            ((x * x + (y - 0.202 * dir).powi(2)).sqrt() - 0.29).abs() < 0.052
                || line(-0.26 * dir, 0.066 * dir, 0.11 * dir, -0.5 * dir)
        }
        7 => line(-0.3, -0.5, 0.294, -0.5) || line(0.294, -0.5, -0.135, 0.51),
        _ => ((x * x + (y.abs() - 0.255).powi(2)).sqrt() - 0.253).abs() < 0.051,
    }
}

struct Shot {
    spread: f32,
    s: f32,
    c: f32,
    roll: (f32, f32),
    scale: f32,
    turn: f32,
    key: (f32, f32),
    sweep: f32,
    macro_view: bool,
}
impl Shot {
    fn new(time: f32, macro_view: bool) -> Self {
        let t = smooth(time);
        let spread = smooth((time - 0.08) / 0.404) * (1. - smooth((time - 0.54) / 0.435));
        let yaw = if macro_view {
            0.85
        } else {
            0.515 + 0.61 * spread - 0.365 * t
        };
        let (s, c) = yaw.sin_cos();
        let roll = if macro_view {
            0.78
        } else {
            0.19 * spread + 0.09 * (PI * t).sin()
        };
        let turn = TAU * (0.3 * smooth(time / 0.51) - 0.1 * smooth((time - 0.53) / 0.46));
        let key = (FRAC_PI_2 * (smooth(time / 0.39) - smooth((time - 0.75) / 0.25))).sin_cos();
        Self {
            spread,
            s,
            c,
            roll: roll.sin_cos(),
            scale: 1.15 + 0.543 * spread - 0.024 * t,
            turn,
            key,
            sweep: 0.38 * (2. * PI * t).sin(),
            macro_view,
        }
    }
    fn pixel(&self, u: f32, v: f32) -> Rgb {
        let Self {
            spread,
            s,
            c,
            roll: (sa, ca),
            scale,
            turn,
            key: (sk, ck),
            sweep,
            macro_view,
        } = *self;
        let (x, y) = if macro_view {
            (
                0.425 * (u * ca - v * sa) + 0.25,
                0.425 * (u * sa + v * ca) + 0.31,
            )
        } else {
            (
                (u * ca - v * sa) * scale + 0.088 - 0.06 * smooth(turn / 1.25) + 0.084 * spread,
                (u * sa + v * ca) * scale + 0.04,
            )
        };
        for (id, m) in STACK.iter().enumerate() {
            let r = m.outer;
            if y.abs() > r {
                continue;
            }
            let fx = (x + (m.front + m.travel * spread) * s) / c;
            let rr = (fx * fx + y * y).sqrt();
            // Intersect the front, exposed outer wall or inside of the through-hole.
            let (side, radius, px, depth) = if rr > r {
                if fx < 0. {
                    continue;
                }
                let wall = (r * r - y * y).sqrt();
                let d = (fx - wall) * c / s / m.depth;
                if d > 1. {
                    continue;
                }
                (1, r, wall, d)
            } else if rr < m.bore {
                let wall = -(m.bore * m.bore - y * y).sqrt();
                let d = (fx - wall) * c / s / m.depth;
                if d > 1. {
                    continue;
                }
                (-1, m.bore, wall, d)
            } else {
                (0, rr, fx, 0.)
            };
            let angle = y.atan2(px);
            let theta = angle + sweep;
            let mut metal = m.metal;
            let mut k;
            if side != 0 {
                let l = theta + 0.66;
                k = (0.14
                    + 1.1 * light(6. * l)
                    + 0.52 * light(9. * (l - 0.36))
                    + 0.57 * light(6. * (l - 1.25)))
                    * (1. - 0.33 * depth);
                if side < 0 {
                    k = 0.11 + 0.27 * depth + 0.12 * (5. * theta).cos()
                } else if m.flutes > 0. {
                    let phase = (angle + turn * 0.26) * m.flutes;
                    let ridge = (phase.sin() * 1.6).clamp(-1., 1.);
                    k *= 0.94 + 0.62 * ridge;
                    if phase.cos() > 0.81 {
                        k *= 0.22
                    }
                } else {
                    k *= 1. + 0.056 * (depth * m.depth * 2250.).sin();
                    if id == 9 {
                        k *= 1.28;
                        if (depth - 0.14).abs() < 0.018 || (depth - 0.82).abs() < 0.018 {
                            k *= 0.22
                        }
                        if (depth - 0.188).abs() < 0.01 || (depth - 0.86).abs() < 0.01 {
                            k += 0.63
                        }
                    }
                }
                if depth < 0.056 || depth > 0.94 {
                    k += 0.5 * light(2.7 * l) + 0.14
                }
                return finish(metal, k);
            }
            let edge = (r - radius).min(radius - m.bore);
            let glint = (theta - 0.59).sin();
            k = 0.225
                + 0.89 * light(4.6 * glint)
                + 0.38 * light(8.2 * (theta + 0.55).sin())
                + 0.34 * light(12. * (theta - 1.14).sin());
            let brushed = 1.
                + 0.043 * (radius * 1861.).sin()
                + 0.03 * (radius * 2950.).cos()
                + 0.018 * (radius * 810.).cos();
            k *= brushed;
            if id > 0 {
                // Soft occlusion around the seat of the adjacent ring.
                let near = (radius - STACK[id - 1].outer).max(0.);
                k *= 1. - (1. - spread) * 0.64 * light(near * 39.);
            }
            if id == 0 {
                let (p, q) = (fx * ck + y * sk, y * ck - fx * sk);
                let cut = ((p * p + (q + 0.048).powi(2)).sqrt() - 0.076)
                    .min((p.abs() - 0.029 - q * 0.12).max(q - 0.145).max(-q));
                if cut < 0. {
                    return [5., 5., 5.];
                }
                if cut < 0.007 {
                    return finish(NICKEL, if p > 0. { 1.3 } else { 0.2 });
                }
                if radius < 0.26 {
                    k = 0.24 + 0.94 * light(3.2 * glint) + 0.62 * light(4. * (theta + 0.71).sin());
                    k *= brushed
                }
                if (radius - 0.267).abs() < 0.003 {
                    k *= 0.13
                }
                if (radius - 0.272).abs() < 0.002 {
                    k += 0.46
                }
            }
            if id == 4 {
                let tick = (angle + FRAC_PI_2 + turn).rem_euclid(TAU) * 100. / TAU;
                let mark = tick.round() as i32;
                let major = mark % 10 == 0;
                let minor = mark % 5 == 0;
                let start = if major {
                    0.739
                } else if minor {
                    0.763
                } else {
                    0.792
                };
                if radius > start
                    && radius < 0.843
                    && (tick - tick.round()).abs() < (if major { 0.118 } else { 0.065 })
                {
                    return finish(if major { BRASS } else { NICKEL }, 0.74 + 0.46 * k);
                }
                if (radius - 0.665).abs() < 0.05 {
                    let n = ((tick / 10.).round() as i32) % 10;
                    let local = (tick - (tick / 10.).round() * 10.) * 0.56;
                    let number = if local < 0. { n } else { 0 };
                    let dx = if n == 0 {
                        0.
                    } else if local < 0. {
                        0.446
                    } else {
                        -0.446
                    };
                    if numeral(number, local + dx, (0.667 - radius) / 0.074) {
                        return finish(NICKEL, 0.72 + 0.45 * k);
                    }
                }
                if (radius - 0.579).abs() < 0.002 || (radius - 0.854).abs() < 0.002 {
                    k += 0.8
                }
                if radius < 0.548 {
                    k *= 0.5
                }
            }
            if id == 3 {
                k = 0.81 + k * 0.8
            }
            if id == 2 {
                if (radius - 0.414).abs() < 0.003 {
                    k *= 0.16
                }
                if (radius - 0.421).abs() < 0.002 {
                    k += 0.8
                }
                if y < -0.39 && fx.abs() < (radius - 0.39) * 0.54 {
                    return finish(BRASS, 1.1);
                }
            }
            if id == 6 {
                k *= 0.65 + 0.35 * (angle * 152. + turn * 39.52).sin()
            }
            if edge < 0.008 && radius > 0.02 {
                let bevel = edge / 0.008;
                if m.metal != BRASS {
                    metal = NICKEL
                }
                k = (0.24 + 1.55 * light(3. * (theta + 0.95 + bevel * 0.7).sin())) * (0.45 + bevel);
            } else if (edge - 0.012).abs() < 0.002 && radius > 0.04 {
                k *= 0.16
            }
            return finish(metal, k);
        }
        // Ground bounce falls away as the cylinder travels off its seat.
        let seat = 0.96 / scale;
        let pool = light((v - seat - 0.012) * 14.) * light(u * 3.2) * (1. - spread);
        let contact = light((v - seat) * 55.) * light(u * 5.) * (1. - spread);
        let glow = (pool * 0.84 - contact * 0.78).max(0.)
            * (1. - smooth((v - 0.89) / 0.11))
            * (1. - smooth((u.abs() - 0.7) / 0.3));
        [8. + glow * 71., 8. + glow * 47., 8. + glow * 23.]
    }
}

fn frame(shot: Shot, w: usize, h: usize) -> Vec<u8> {
    let mut data = vec![0; w * h * 3];

    std::thread::scope(|scope| {
        let shot = &shot;
        let stride = h.div_ceil(8);
        for (j, chunk) in data.chunks_mut(3 * w * stride).enumerate() {
            scope.spawn(move || {
                for (i, px) in chunk.chunks_exact_mut(3).enumerate() {
                    let x = (i % w) as f32;
                    let y = (i / w + j * stride) as f32;
                    let mut rgb = [0.; 3];
                    for (a, b) in [
                        (0.125, 0.625),
                        (0.625, 0.875),
                        (0.875, 0.375),
                        (0.375, 0.125),
                    ] {
                        let val = shot.pixel(
                            (2. * (x + a) - w as f32) / w as f32,
                            (2. * (y + b) - h as f32) / w as f32,
                        );
                        for k in 0..3 {
                            rgb[k] += val[k] * 0.25
                        }
                    }
                    for k in 0..3 {
                        px[k] = rgb[k].round() as u8
                    }
                }
            });
        }
    });
    data
}
fn encode(w: usize, h: usize, args: &[&str], frames: impl Iterator<Item = Shot>) {
    let mut child = Command::new(std::env::args().nth(1).expect("ffmpeg path"))
        .args([
            "-loglevel",
            "error",
            "-y",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-s",
            &format!("{w}x{h}"),
            "-r",
            "60",
            "-i",
            "-",
            "-an",
        ])
        .args(args)
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    for (i, shot) in frames.enumerate() {
        if i % 30 == 0 {
            eprintln!("{}: frame {i}", args.last().unwrap())
        }
        child
            .stdin
            .as_mut()
            .unwrap()
            .write_all(&frame(shot, w, h))
            .unwrap();
    }
    assert!(child.wait().unwrap().success());
}
fn main() {
    if std::env::args().any(|a| a == "--proof") {
        for (t, name) in [(0., "start.png"), (0.5, "open.png"), (1., "end.png")] {
            encode(640, 640, &[name], std::iter::once(Shot::new(t, false)));
        }
        encode(
            912,
            608,
            &["detail.png"],
            std::iter::once(Shot::new(0., true)),
        );
        return;
    }
    encode(
        1536,
        1024,
        &["-c:v", "libwebp", "-quality", "89", "detail.webp"],
        std::iter::once(Shot::new(0., true)),
    );
    encode(
        SIZE,
        SIZE,
        &[
            "-c:v",
            "libx264",
            "-threads",
            "4",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            "19",
            "-g",
            "5",
            "-bf",
            "0",
            "-movflags",
            "+faststart",
            "mechanism.mp4",
        ],
        (0..=LAST).map(|i| Shot::new(i as f32 / LAST as f32, false)),
    );
    // Derive the poster from decoded frame zero, including the film's color conversion.
    assert!(Command::new(std::env::args().nth(1).unwrap())
        .args([
            "-loglevel",
            "error",
            "-y",
            "-i",
            "mechanism.mp4",
            "-frames:v",
            "1",
            "-c:v",
            "libwebp",
            "-quality",
            "95",
            "dial.webp"
        ])
        .status()
        .unwrap()
        .success());
}
