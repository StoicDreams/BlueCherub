//! Stage evaluation: where each cast member stands, and what each camera sees, on every frame of a scene.
//!
//! A version 2 scene places drawings on a stage. Each member's own parts are posed by `scene.rs`, in the drawing's
//! coordinates. This works out the one transform that puts the whole member on the stage, so changing one character
//! never means posing the others again.

use crate::scene::{Key, MAX_FPS, MAX_FRAMES, MAX_KEYS, MAX_OUTPUT_VALUES, Matrix, VALUES_PER_PART, check_finite, held_value_at, value_at};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// The scene format with a stage and a cast.
const STAGE_VERSION: u32 = 2;
const MAX_CAST: usize = 200;
const MAX_CAMERAS: usize = 20;
/// Values written for each camera in each frame: the left, top, width, and height it sees.
const VALUES_PER_CAMERA: usize = 4;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StageScene {
    pub format_version: u32,
    pub fps: u32,
    pub frame_count: u32,
    #[serde(default = "one_frame")]
    pub hold_frames: u32,
    pub stage: Stage,
    #[serde(default)]
    pub cast: Vec<CastMember>,
    #[serde(default)]
    pub cameras: Vec<Camera>,
    #[serde(default)]
    pub tracks: Vec<StageTrack>,
}

#[derive(Deserialize)]
pub struct Stage {
    pub width: f64,
    pub height: f64,
}

/// A drawing on the stage. `x` and `y` are where the drawing's own 0, 0 point lands, which is also the point it turns and
/// scales around. The values are used wherever a property has no keys.
#[derive(Deserialize)]
pub struct CastMember {
    pub id: String,
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default = "one")]
    pub scale: f64,
}

#[derive(Deserialize)]
pub struct Camera {
    pub id: String,
    pub aspect: [f64; 2],
    pub x: f64,
    pub y: f64,
    #[serde(default = "one")]
    pub zoom: f64,
}

/// A track moves a camera, a whole cast member, or (with `part`) one part of a member, which `scene.rs` poses.
#[derive(Deserialize)]
pub struct StageTrack {
    #[serde(default)]
    pub cast: Option<String>,
    #[serde(default)]
    pub camera: Option<String>,
    #[serde(default)]
    pub part: Option<String>,
    pub property: StageProperty,
    pub keys: Vec<Key>,
}

#[derive(Deserialize, Clone, Copy, PartialEq, Eq, Hash, Debug)]
#[serde(rename_all = "camelCase")]
pub enum StageProperty {
    X,
    Y,
    Rotate,
    ScaleX,
    ScaleY,
    Opacity,
    /// Who is in front. Higher is nearer, and it holds until its next key.
    Layer,
    Zoom,
    /// Only for parts.
    Swap,
}

fn one() -> f64 {
    1.0
}

fn one_frame() -> u32 {
    1
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StageTable {
    pub fps: u32,
    pub frame_count: u32,
    /// Cast ids, in the order their values appear in each frame.
    pub cast: Vec<String>,
    pub values_per_cast: usize,
    /// For each frame, for each member: `a b c d e f opacity layer`.
    pub values: Vec<f64>,
    pub cameras: Vec<String>,
    /// For each frame, for each camera: the `x y width height` of the stage it sees.
    pub camera_values: Vec<f64>,
}

fn check_ids<'a>(ids: impl Iterator<Item = &'a str>, what: &str) -> Result<IdIndex, String> {
    let mut index = HashMap::new();
    for (i, id) in ids.enumerate() {
        if id.is_empty() || index.insert(id.to_string(), i).is_some() {
            return Err(format!("The scene has an empty or repeated {what} id: {id}"));
        }
    }
    Ok(index)
}

/// Where each id is in its list.
type IdIndex = HashMap<String, usize>;

/// Checks the scene and sorts its keys. Returns the places of the cast members and of the cameras.
fn validate(scene: &mut StageScene) -> Result<(IdIndex, IdIndex), String> {
    if scene.format_version != STAGE_VERSION {
        return Err(format!("Unsupported scene format version {}", scene.format_version));
    }
    if scene.fps == 0 || scene.fps > MAX_FPS {
        return Err(format!("fps must be between 1 and {MAX_FPS}"));
    }
    if scene.frame_count == 0 || scene.frame_count > MAX_FRAMES {
        return Err(format!("frameCount must be between 1 and {MAX_FRAMES}"));
    }
    if scene.hold_frames == 0 || scene.hold_frames > scene.frame_count {
        return Err("holdFrames must be at least 1 and no more than frameCount".into());
    }
    let sized = |v: f64| v.is_finite() && v > 0.0;
    if !sized(scene.stage.width) || !sized(scene.stage.height) {
        return Err("The stage needs a width and height above 0".into());
    }
    if scene.cast.len() > MAX_CAST {
        return Err(format!("A scene can have at most {MAX_CAST} cast members"));
    }
    if scene.cameras.len() > MAX_CAMERAS {
        return Err(format!("A scene can have at most {MAX_CAMERAS} cameras"));
    }
    if scene.frame_count as usize * scene.cast.len() * VALUES_PER_PART > MAX_OUTPUT_VALUES {
        return Err("The scene is too long for this many cast members".into());
    }
    let cast = check_ids(scene.cast.iter().map(|m| m.id.as_str()), "cast")?;
    let cameras = check_ids(scene.cameras.iter().map(|c| c.id.as_str()), "camera")?;
    for member in &scene.cast {
        for value in [member.x, member.y, member.scale] {
            check_finite(value, &format!("The place of {}", member.id))?;
        }
    }
    for camera in &scene.cameras {
        check_finite(camera.x, &format!("The place of camera {}", camera.id))?;
        check_finite(camera.y, &format!("The place of camera {}", camera.id))?;
        if !sized(camera.zoom) || !sized(camera.aspect[0]) || !sized(camera.aspect[1]) {
            return Err(format!("Camera {} needs a zoom and shape above 0", camera.id));
        }
    }
    let mut seen = HashSet::new();
    let mut total_keys = 0;
    for track in &mut scene.tracks {
        let (kind, id, known) = match (&track.cast, &track.camera) {
            (Some(id), None) => ("cast member", id, cast.contains_key(id)),
            (None, Some(id)) => ("camera", id, cameras.contains_key(id)),
            _ => return Err("A track must move either a cast member or a camera".into()),
        };
        if !known {
            return Err(format!("A track uses an unknown {kind} {id}"));
        }
        if track.part.is_some() {
            if track.camera.is_some() {
                return Err(format!("Camera {id} has no parts"));
            }
            continue;
        }
        use StageProperty::*;
        let allowed = if track.camera.is_some() { matches!(track.property, X | Y | Zoom) } else { !matches!(track.property, Zoom | Swap) };
        if !allowed {
            return Err(format!("A {kind} can't key {:?}", track.property));
        }
        if !seen.insert((kind, id.clone(), track.property)) {
            return Err(format!("{id} has more than one {:?} track", track.property));
        }
        if track.keys.is_empty() {
            return Err(format!("A {:?} track for {id} has no keys", track.property));
        }
        total_keys += track.keys.len();
        if total_keys > MAX_KEYS {
            return Err(format!("A scene can have at most {MAX_KEYS} keys"));
        }
        for key in &track.keys {
            check_finite(key.value, &format!("A key value for {id}"))?;
            if track.property == Zoom && key.value <= 0.0 {
                return Err(format!("The zoom of camera {id} must stay above 0"));
            }
        }
        track.keys.sort_by_key(|key| key.frame);
        if let Some(pair) = track.keys.windows(2).find(|pair| pair[0].frame == pair[1].frame) {
            return Err(format!("{id} has two keys on frame {}", pair[0].frame));
        }
    }
    Ok((cast, cameras))
}

/// Work out every cast member's place, and what every camera sees, for every frame.
pub fn evaluate(mut scene: StageScene) -> Result<StageTable, String> {
    let (cast, cameras) = validate(&mut scene)?;
    let mut member_tracks: Vec<Vec<&StageTrack>> = vec![Vec::new(); scene.cast.len()];
    let mut camera_tracks: Vec<Vec<&StageTrack>> = vec![Vec::new(); scene.cameras.len()];
    for track in scene.tracks.iter().filter(|t| t.part.is_none()) {
        if let Some(id) = &track.cast {
            member_tracks[cast[id]].push(track);
        } else if let Some(id) = &track.camera {
            camera_tracks[cameras[id]].push(track);
        }
    }
    let frames = scene.frame_count as usize;
    let mut values = Vec::with_capacity(frames * scene.cast.len() * VALUES_PER_PART);
    let mut camera_values = Vec::with_capacity(frames * scene.cameras.len() * VALUES_PER_CAMERA);
    for frame in 0..scene.frame_count {
        let held = frame - frame % scene.hold_frames;
        for (member, tracks) in scene.cast.iter().zip(&member_tracks) {
            let (mut x, mut y, mut rotate) = (member.x, member.y, 0.0);
            let (mut scale_x, mut scale_y, mut opacity, mut layer) = (member.scale, member.scale, 1.0, 0.0);
            for track in tracks {
                match track.property {
                    StageProperty::X => x = value_at(&track.keys, held),
                    StageProperty::Y => y = value_at(&track.keys, held),
                    StageProperty::Rotate => rotate = value_at(&track.keys, held),
                    StageProperty::ScaleX => scale_x = value_at(&track.keys, held),
                    StageProperty::ScaleY => scale_y = value_at(&track.keys, held),
                    StageProperty::Opacity => opacity = value_at(&track.keys, held).clamp(0.0, 1.0),
                    StageProperty::Layer => layer = held_value_at(&track.keys, held).round(),
                    StageProperty::Zoom | StageProperty::Swap => {}
                }
            }
            let m = Matrix::translate(x, y).then(Matrix::rotate(rotate)).then(Matrix::scale(scale_x, scale_y));
            values.extend_from_slice(&[m.a, m.b, m.c, m.d, m.e, m.f, opacity, layer]);
        }
        // Cameras move on every frame, even when the drawings animate on twos, so a pan stays smooth.
        for (camera, tracks) in scene.cameras.iter().zip(&camera_tracks) {
            let (mut x, mut y, mut zoom) = (camera.x, camera.y, camera.zoom);
            for track in tracks {
                match track.property {
                    StageProperty::X => x = value_at(&track.keys, frame),
                    StageProperty::Y => y = value_at(&track.keys, frame),
                    StageProperty::Zoom => zoom = value_at(&track.keys, frame),
                    _ => {}
                }
            }
            // At zoom 1, the largest frame of the camera's shape that fits the stage.
            let aspect = camera.aspect[0] / camera.aspect[1];
            let width = scene.stage.width.min(scene.stage.height * aspect) / zoom;
            let height = width / aspect;
            camera_values.extend_from_slice(&[x - width / 2.0, y - height / 2.0, width, height]);
        }
    }
    Ok(StageTable {
        fps: scene.fps,
        frame_count: scene.frame_count,
        cast: scene.cast.into_iter().map(|m| m.id).collect(),
        values_per_cast: VALUES_PER_PART,
        values,
        cameras: scene.cameras.into_iter().map(|c| c.id).collect(),
        camera_values,
    })
}

/// Evaluate a version 2 scene given as JSON, and return the stage table as JSON.
pub fn evaluate_json(scene: &str) -> Result<String, String> {
    let scene: StageScene = serde_json::from_str(scene).map_err(|e| format!("Invalid scene data: {e}"))?;
    serde_json::to_string(&evaluate(scene)?).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(rest: &str) -> Result<StageTable, String> {
        let json = format!(r#"{{"formatVersion":2,"fps":24,"frameCount":5,"stage":{{"width":1920,"height":1080}},{rest}}}"#);
        evaluate(serde_json::from_str(&json).unwrap())
    }

    fn close(actual: &[f64], expected: &[f64]) {
        assert_eq!(actual.len(), expected.len());
        for (a, e) in actual.iter().zip(expected) {
            assert!((a - e).abs() < 1e-9, "{actual:?} is not {expected:?}");
        }
    }

    #[test]
    fn members_stand_where_they_are_placed() {
        let t = run(r#""cast":[{"id":"a","x":200,"y":420,"scale":2},{"id":"b"}]"#).unwrap();
        assert_eq!(t.cast, ["a", "b"]);
        close(&t.values[0..8], &[2.0, 0.0, 0.0, 2.0, 200.0, 420.0, 1.0, 0.0]);
        close(&t.values[8..16], &[1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0]);
    }

    #[test]
    fn keys_replace_the_placed_value_and_layers_hold() {
        let t = run(
            r#""cast":[{"id":"a","x":50}],"tracks":[
            {"cast":"a","property":"x","keys":[{"frame":4,"value":8},{"frame":0,"value":0,"ease":"linear"}]},
            {"cast":"a","property":"layer","keys":[{"frame":0,"value":0},{"frame":4,"value":3}]},
            {"cast":"a","part":"head","property":"swap","keys":[]}]"#,
        )
        .unwrap();
        close(&[t.values[2 * 8 + 4], t.values[3 * 8 + 7], t.values[4 * 8 + 7]], &[4.0, 0.0, 3.0]);
    }

    #[test]
    fn cameras_frame_the_stage_and_ignore_twos() {
        let t = run(
            r#""holdFrames":2,"cameras":[{"id":"wide","aspect":[16,9],"x":960,"y":540},{"id":"tall","aspect":[9,16],"x":960,"y":540,"zoom":2}],
            "tracks":[{"camera":"wide","property":"x","keys":[{"frame":0,"value":960,"ease":"linear"},{"frame":4,"value":1000}]}]"#,
        )
        .unwrap();
        close(&t.camera_values[0..4], &[0.0, 0.0, 1920.0, 1080.0]);
        close(&t.camera_values[4..8], &[960.0 - 151.875, 270.0, 303.75, 540.0]);
        close(&t.camera_values[8..9], &[10.0]);
    }

    #[test]
    fn bad_scenes_are_refused_with_a_reason() {
        let cases = [
            (r#""cast":[{"id":"a"},{"id":"a"}]"#, "repeated cast id"),
            (r#""tracks":[{"cast":"z","part":"head","property":"x","keys":[]}]"#, "unknown cast member z"),
            (r#""tracks":[{"property":"x","keys":[]}]"#, "either a cast member or a camera"),
            (r#""cast":[{"id":"a"}],"tracks":[{"cast":"a","property":"zoom","keys":[{"frame":0,"value":1}]}]"#, "can't key Zoom"),
            (r#""cast":[{"id":"a"}],"tracks":[{"cast":"a","property":"x","keys":[]}]"#, "has no keys"),
            (r#""cameras":[{"id":"c","aspect":[16,9],"x":0,"y":0,"zoom":0}]"#, "above 0"),
        ];
        for (json, reason) in cases {
            let error = run(json).unwrap_err();
            assert!(error.contains(reason), "{error} should say {reason}");
        }
        assert!(evaluate_json(r#"{"formatVersion":1,"fps":24,"frameCount":1,"stage":{"width":1,"height":1}}"#).unwrap_err().contains("version 1"));
    }
}
