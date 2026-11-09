import CoreGraphics
import Foundation

guard CommandLine.arguments.count == 3,
      let x = Double(CommandLine.arguments[1]),
      let y = Double(CommandLine.arguments[2]) else {
    fputs("usage: post_ping.swift X Y\n", stderr)
    exit(2)
}

let point = CGPoint(x: x, y: y)
for kind in [CGEventType.leftMouseDown, CGEventType.leftMouseUp] {
    guard let event = CGEvent(
        mouseEventSource: nil,
        mouseType: kind,
        mouseCursorPosition: point,
        mouseButton: .left
    ) else {
        fputs("CLICK_FAILED\n", stderr)
        exit(1)
    }
    event.post(tap: .cghidEventTap)
}
Thread.sleep(forTimeInterval: 0.2)

func key(_ code: CGKeyCode, _ flags: CGEventFlags) {
    guard let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true),
          let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) else {
        fputs("CLICK_FAILED\n", stderr)
        exit(1)
    }
    down.flags = flags
    up.flags = flags
    down.post(tap: .cghidEventTap)
    up.post(tap: .cghidEventTap)
}

key(9, .maskCommand)
Thread.sleep(forTimeInterval: 0.25)
key(36, [])
