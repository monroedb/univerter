// svg-raster: rasterise an SVG with macOS's own renderer (CoreSVG through NSImage), with full analytic antialiasing,
// into an sRGB PNG. Used by scripts/lib/app-icon.mjs for the app icon and favicons (smoother edges than a browser
// screenshot).   swiftc -O svg-raster.swift -o svg-raster && ./svg-raster <in.svg> <out.png> <width> <height>
import AppKit
import UniformTypeIdentifiers

let args = CommandLine.arguments
guard args.count == 5, let w = Int(args[3]), let h = Int(args[4]) else {
	FileHandle.standardError.write("usage: svg-raster <in.svg> <out.png> <width> <height>\n".data(using: .utf8)!)
	exit(2)
}
guard let image = NSImage(contentsOf: URL(fileURLWithPath: args[1])) else {
	FileHandle.standardError.write("cannot read \(args[1])\n".data(using: .utf8)!)
	exit(1)
}
let srgb = CGColorSpace(name: CGColorSpace.sRGB)!
let cg = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: srgb, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
cg.setShouldAntialias(true)
cg.setAllowsAntialiasing(true)
cg.interpolationQuality = .high
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(cgContext: cg, flipped: false)
image.draw(in: NSRect(x: 0, y: 0, width: w, height: h), from: .zero, operation: .copy, fraction: 1)
NSGraphicsContext.restoreGraphicsState()
let out = CGImageDestinationCreateWithURL(URL(fileURLWithPath: args[2]) as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(out, cg.makeImage()!, nil)
guard CGImageDestinationFinalize(out) else { exit(1) }
