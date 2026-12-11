// Renders the Canopy Manifest Dock icon: the app's airplane mark on its mint container.
// Usage: swift make-icon.swift <output.png> <pixel size>
import AppKit

let arguments = CommandLine.arguments
let output = URL(fileURLWithPath: arguments[1])
let size = CGFloat(Double(arguments[2]) ?? 1024)

func color(_ hex: UInt32) -> NSColor {
  NSColor(srgbRed: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255,
          blue: CGFloat(hex & 0xff) / 255, alpha: 1)
}

let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size), pixelsHigh: Int(size), bitsPerSample: 8,
                              samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                              bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)

// macOS icon grid: an 824-unit rounded square centered on a 1024-unit canvas.
let inset = size * 100 / 1024
let tile = NSRect(x: inset, y: inset, width: size - inset * 2, height: size - inset * 2)
let shadow = NSShadow()
shadow.shadowColor = NSColor.black.withAlphaComponent(0.25)
shadow.shadowOffset = NSSize(width: 0, height: -size * 0.01)
shadow.shadowBlurRadius = size * 0.02
shadow.set()
let shape = NSBezierPath(roundedRect: tile, xRadius: tile.width * 0.225, yRadius: tile.width * 0.225)
color(0xADF2C6).setFill()
shape.fill()
NSShadow().set()

let configuration = NSImage.SymbolConfiguration(pointSize: size * 0.42, weight: .semibold)
  .applying(.init(paletteColors: [color(0x0B5434)]))
if let symbol = NSImage(systemSymbolName: "airplane", accessibilityDescription: nil)?.withSymbolConfiguration(configuration) {
  let transform = NSAffineTransform()
  transform.translateX(by: size / 2, yBy: size / 2)
  transform.rotate(byDegrees: 90)
  transform.concat()
  let bounds = NSRect(x: -symbol.size.width / 2, y: -symbol.size.height / 2, width: symbol.size.width, height: symbol.size.height)
  symbol.draw(in: bounds)
}

NSGraphicsContext.restoreGraphicsState()
try! bitmap.representation(using: .png, properties: [:])!.write(to: output)
