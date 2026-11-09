import Foundation
let url = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let v = try url.resourceValues(forKeys: [.isUbiquitousItemKey, .isPackageKey, .ubiquitousItemIsUploadedKey, .ubiquitousItemIsUploadingKey, .ubiquitousItemUploadingErrorKey])
let result: [String:Any] = [
"path": url.path,
"is_package": v.isPackage.map { $0 as Any } ?? NSNull(),
"is_ubiquitous": v.isUbiquitousItem.map { $0 as Any } ?? NSNull(),
"is_uploaded": v.ubiquitousItemIsUploaded.map { $0 as Any } ?? NSNull(),
"is_uploading": v.ubiquitousItemIsUploading.map { $0 as Any } ?? NSNull(),
"upload_error": v.ubiquitousItemUploadingError.map { $0.localizedDescription as Any } ?? NSNull(),
"observed_at_utc": ISO8601DateFormatter().string(from: Date())
]
let data = try JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted,.sortedKeys])
print(String(data: data, encoding: .utf8)!)
try data.write(to: URL(fileURLWithPath: CommandLine.arguments[2]), options: .withoutOverwriting)

