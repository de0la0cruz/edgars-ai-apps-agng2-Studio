import CoreGraphics
import Foundation

func num(_ value: Any?) -> Double {
    (value as? NSNumber)?.doubleValue ?? 0
}

let info = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as! [[String: Any]]
var rows: [[String: Any]] = []
for window in info {
    let owner = window["kCGWindowOwnerName"] as? String ?? ""
    if owner != "Grok Bot" { continue }
    let bounds = window["kCGWindowBounds"] as? [String: Any] ?? [:]
    rows.append([
        "owner": owner,
        "name": window["kCGWindowName"] as? String ?? "",
        "x": num(bounds["X"]),
        "y": num(bounds["Y"]),
        "width": num(bounds["Width"]),
        "height": num(bounds["Height"]),
        "layer": Int(num(window["kCGWindowLayer"])),
    ])
}
let data = try JSONSerialization.data(withJSONObject: rows)
FileHandle.standardOutput.write(data)
FileHandle.standardOutput.write(Data([0x0A]))
