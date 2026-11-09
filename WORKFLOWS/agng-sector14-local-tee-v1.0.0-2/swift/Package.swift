// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "Sector14Attestor",
    platforms: [
        .macOS(.v13)
    ],
    products: [
        .executable(name: "sector14-attestor", targets: ["Sector14Attestor"])
    ],
    targets: [
        .executableTarget(
            name: "Sector14Attestor",
            path: "Sources/Sector14Attestor",
            linkerSettings: [
                .linkedFramework("Security")
            ]
        )
    ]
)
