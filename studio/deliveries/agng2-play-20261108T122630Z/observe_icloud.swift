import Foundation
let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let keys: Set<URLResourceKey> = [
  .isRegularFileKey, .isUbiquitousItemKey, .ubiquitousItemIsUploadedKey,
  .ubiquitousItemIsUploadingKey, .ubiquitousItemUploadingErrorKey
]
var records: [[String: Any]] = []
if let iterator = FileManager.default.enumerator(at: root, includingPropertiesForKeys: Array(keys), options: []) {
  for case let url as URL in iterator {
    do {
      let value = try url.resourceValues(forKeys: keys)
      if value.isRegularFile != true { continue }
      records.append([
        "path": String(url.path.dropFirst(root.path.count + 1)),
        "is_ubiquitous": value.isUbiquitousItem.map { $0 as Any } ?? NSNull(),
        "is_uploaded": value.ubiquitousItemIsUploaded.map { $0 as Any } ?? NSNull(),
        "is_uploading": value.ubiquitousItemIsUploading.map { $0 as Any } ?? NSNull(),
        "upload_error": value.ubiquitousItemUploadingError.map { $0.localizedDescription as Any } ?? NSNull()
      ])
    } catch {
      records.append(["path": url.lastPathComponent, "resource_error": error.localizedDescription])
    }
  }
}
let report: [String: Any] = [
  "observed_at_utc": ISO8601DateFormatter().string(from: Date()),
  "directory": root.path,
  "observation_method": "Foundation URLResourceValues iCloud upload metadata",
  "files": records.sorted { ($0["path"] as! String) < ($1["path"] as! String) }
]
let data = try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys])
if CommandLine.arguments.count > 2 {
  let output = URL(fileURLWithPath: CommandLine.arguments[2])
  if FileManager.default.fileExists(atPath: output.path) { fatalError("Create-once report already exists") }
  try data.write(to: output, options: .withoutOverwriting)
}
let pending = records.filter { ($0["is_uploaded"] as? Bool) != true }
let archive = records.filter { ($0["path"] as? String) == "AGNG2 Play.zip" }
let summary: [String: Any] = [
  "files_observed": records.count,
  "all_files_reported_uploaded": !records.isEmpty && pending.isEmpty,
  "not_confirmed_uploaded": pending,
  "archive": archive
]
let summaryData = try JSONSerialization.data(withJSONObject: summary, options: [.prettyPrinted, .sortedKeys])
print(String(data: summaryData, encoding: .utf8)!)

