//! The look: the window's ground colours, the page's own, so no flash shows before it paints.

pub const GROUND_LIGHT: (u8, u8, u8) = (0xf3, 0xf6, 0xf7);
pub const GROUND_DARK: (u8, u8, u8) = (0x0b, 0x15, 0x1b);

/// `(0xf3, 0xf6, 0xf7)` is `"#f3f6f7"`.
pub fn hex(rgb: (u8, u8, u8)) -> String {
    format!("#{:02x}{:02x}{:02x}", rgb.0, rgb.1, rgb.2)
}
