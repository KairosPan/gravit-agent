// Draws the app icon's source: the open-G mark (the site's favicon path, 24 px grid) in the accent cyan on the
// dark ground, on macOS's icon grid (a 824 px tile on a 1024 px canvas). Usage: swift make-icon.swift <out.png>
import AppKit

let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "source.png"
let size = 1024
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4,
                           hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
let ctx = NSGraphicsContext.current!.cgContext
ctx.clear(CGRect(x: 0, y: 0, width: size, height: size))

// the tile
let tile = CGRect(x: 100, y: 100, width: 824, height: 824)
ctx.addPath(CGPath(roundedRect: tile, cornerWidth: 185, cornerHeight: 185, transform: nil))
ctx.setFillColor(CGColor(red: 0x0b / 255.0, green: 0x15 / 255.0, blue: 0x1b / 255.0, alpha: 1))
ctx.fillPath()

// the mark: M19.5 8.5 A8.5 8.5 0 1 0 20.5 12 h-7.5, in SVG's y-down grid; flipped into the tile
let scale: CGFloat = 520.0 / 24.0
ctx.translateBy(x: 512 - 12 * scale, y: 512 + 12 * scale)
ctx.scaleBy(x: scale, y: -scale)
let cx: CGFloat = 12, cy: CGFloat = 12, r: CGFloat = 8.5
let start = atan2(8.5 - cy, 19.5 - cx)   // the arc's first point (19.5, 8.5)
let end = atan2(12 - cy, 20.5 - cx)      // its last point (20.5, 12)
let mark = CGMutablePath()
mark.move(to: CGPoint(x: 19.5, y: 8.5))
// the long way round, counter-clockwise on screen (SVG sweep-flag 0), which is clockwise in this flipped space
mark.addArc(center: CGPoint(x: cx, y: cy), radius: r, startAngle: start, endAngle: end, clockwise: true)
mark.addLine(to: CGPoint(x: 13.0, y: 12.0))
ctx.addPath(mark)
ctx.setStrokeColor(CGColor(red: 0x35 / 255.0, green: 0xd6 / 255.0, blue: 0xe3 / 255.0, alpha: 1))
ctx.setLineWidth(2.2)
ctx.setLineCap(.round)
ctx.setLineJoin(.round)
ctx.strokePath()
NSGraphicsContext.restoreGraphicsState()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
print("wrote \(out)")
