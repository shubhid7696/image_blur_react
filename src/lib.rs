//! WebAssembly bindings for the image_blur library.

use wasm_bindgen::prelude::*;

fn js_err(err: image_blur::Error) -> JsError {
    JsError::new(&err.to_string())
}

/// Reads the JavaScript form, 11 numbers per line segment:
/// x1, y1, x2, y2, radius, strokeId, blur, red, green, blue, opacity.
/// Segments with the same id that join up become one stroke. None if malformed.
fn parse_strokes(flat: &[f32]) -> Option<Vec<image_blur::Stroke>> {
    if flat.len() % 11 != 0 {
        return None;
    }
    let mut strokes: Vec<(f32, image_blur::Stroke)> = Vec::new();
    for v in flat.chunks_exact(11) {
        if !v[7..10].iter().all(|c| (0.0..=255.0).contains(c)) {
            return None;
        }
        let (from, to) = ((v[0], v[1]), (v[2], v[3]));
        match strokes.last_mut() {
            Some((id, stroke)) if *id == v[5] && stroke.points.last() == Some(&from) => {
                stroke.points.push(to)
            }
            _ => strokes.push((
                v[5],
                image_blur::Stroke {
                    points: if from == to { vec![from] } else { vec![from, to] },
                    radius: v[4],
                    blur: v[6],
                    color: [v[7].round() as u8, v[8].round() as u8, v[9].round() as u8],
                    opacity: v[10],
                },
            )),
        }
    }
    Some(strokes.into_iter().map(|(_, stroke)| stroke).collect())
}

fn strokes_of(flat: &[f32]) -> Result<Vec<image_blur::Stroke>, JsError> {
    parse_strokes(flat).ok_or_else(|| js_err(image_blur::Error::InvalidStroke))
}

#[wasm_bindgen(getter_with_clone)]
pub struct Patch {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    pub pixels: Vec<u8>,
}

#[wasm_bindgen]
pub struct Editor(image_blur::Editor);

fn patch(result: Result<image_blur::Patch, image_blur::Error>) -> Result<Patch, JsError> {
    let p = result.map_err(js_err)?;
    Ok(Patch {
        x: p.x,
        y: p.y,
        width: p.width,
        height: p.height,
        pixels: p.pixels,
    })
}

#[wasm_bindgen]
impl Editor {
    #[wasm_bindgen(constructor)]
    pub fn new(bytes: &[u8]) -> Result<Editor, JsError> {
        image_blur::Editor::new(bytes).map(Editor).map_err(js_err)
    }

    #[wasm_bindgen(getter)]
    pub fn width(&self) -> u32 {
        self.0.size().0
    }

    #[wasm_bindgen(getter)]
    pub fn height(&self) -> u32 {
        self.0.size().1
    }

    #[wasm_bindgen(getter, js_name = canUndo)]
    pub fn can_undo(&self) -> bool {
        self.0.can_undo()
    }

    #[wasm_bindgen(getter, js_name = canReset)]
    pub fn can_reset(&self) -> bool {
        self.0.can_reset()
    }

    pub fn prepare(&mut self, sigma: f32) -> Result<(), JsError> {
        self.0.prepare(sigma).map_err(js_err)
    }

    pub fn frame(&mut self) -> Result<Patch, JsError> {
        patch(self.0.frame())
    }

    #[wasm_bindgen(js_name = addStroke)]
    pub fn add_stroke(&mut self, segments: &[f32]) -> Result<Patch, JsError> {
        // The editor takes one stroke per call.
        match strokes_of(segments)?.as_slice() {
            [stroke] => patch(self.0.add_stroke(stroke)),
            _ => Err(js_err(image_blur::Error::InvalidStroke)),
        }
    }

    pub fn rotate(&mut self, clockwise: bool) -> Result<Patch, JsError> {
        patch(self.0.rotate(clockwise))
    }

    pub fn crop(&mut self, x: u32, y: u32, width: u32, height: u32) -> Result<Patch, JsError> {
        patch(self.0.crop(x, y, width, height))
    }

    pub fn undo(&mut self) -> Result<Patch, JsError> {
        patch(self.0.undo())
    }

    pub fn reset(&mut self) -> Result<Patch, JsError> {
        patch(self.0.reset())
    }

    #[wasm_bindgen(js_name = setMaxLayers)]
    pub fn set_max_layers(&mut self, max_layers: u8) -> Result<Patch, JsError> {
        patch(self.0.set_max_layers(max_layers))
    }

    pub fn export(&mut self) -> Result<Vec<u8>, JsError> {
        self.0.export().map_err(js_err)
    }
}

#[wasm_bindgen(js_name = blur)]
pub fn blur_wasm(input: &[u8], sigma: f32) -> Result<Vec<u8>, JsError> {
    image_blur::blur(input, sigma).map_err(js_err)
}

#[wasm_bindgen(js_name = blurBrush)]
pub fn blur_brush_wasm(input: &[u8], segments: &[f32], max_layers: u8) -> Result<Vec<u8>, JsError> {
    image_blur::blur_brush(input, &strokes_of(segments)?, max_layers).map_err(js_err)
}

#[wasm_bindgen(js_name = mimeType)]
pub fn mime_type(input: &[u8]) -> String {
    image::guess_format(input).map_or_else(|_| String::new(), |f| f.to_mime_type().into())
}

#[cfg(test)]
mod tests {
    use super::parse_strokes;

    #[test]
    fn joined_segments_become_one_stroke() {
        let seg = |x1: f32, x2: f32, id: f32| [x1, 0.0, x2, 0.0, 2.0, id, 0.0, 9.0, 8.0, 7.0, 1.0];
        let flat = [seg(1.0, 1.0, 1.0), seg(1.0, 5.0, 1.0), seg(5.0, 9.0, 1.0), seg(9.0, 9.0, 2.0)].concat();
        let out = parse_strokes(&flat).unwrap();
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].points, [(1.0, 0.0), (5.0, 0.0), (9.0, 0.0)]);
        assert_eq!(out[1].points, [(9.0, 0.0)]);
        assert!(parse_strokes(&flat[..5]).is_none());
    }
}
