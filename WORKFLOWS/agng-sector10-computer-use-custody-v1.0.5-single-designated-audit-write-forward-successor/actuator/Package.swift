// swift-tools-version: 5.9

import PackageDescription

let package = Package(
    name: "AGNGSector10Actuator",
    platforms: [
        .macOS(.v13)
    ],
    products: [
        .executable(
            name: "agng-sector10-actuator",
            targets: ["AGNGActuator"]
        )
    ],
    targets: [
        .executableTarget(
            name: "AGNGActuator",
            linkerSettings: [
                .linkedFramework("ApplicationServices"),
                .linkedFramework("AppKit"),
                .linkedFramework("CryptoKit"),
                .linkedFramework("Security"),
                .linkedFramework("SystemConfiguration")
            ]
        )
    ]
)
