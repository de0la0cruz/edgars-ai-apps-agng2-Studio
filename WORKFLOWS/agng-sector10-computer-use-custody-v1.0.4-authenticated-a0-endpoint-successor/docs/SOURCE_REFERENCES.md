# Primary sources

Accessed for package design on 2026-08-15. These links are research evidence,
not authority to install or mutate the host.

## Apple UI, events, and privacy

- Apple Human Interface Guidelines, Windows: <https://developer.apple.com/design/human-interface-guidelines/windows>
- `NSWorkspace.frontmostApplication`: <https://developer.apple.com/documentation/appkit/nsworkspace/frontmostapplication>
- Cocoa Event Handling Guide, Event Architecture: <https://developer.apple.com/library/archive/documentation/Cocoa/Conceptual/EventOverview/EventArchitecture/EventArchitecture.html>
- CoreGraphics window-list option constants: <https://developer.apple.com/documentation/coregraphics/window-list-option-constants>
- ScreenCaptureKit `SCContentFilter`: <https://developer.apple.com/documentation/screencapturekit/sccontentfilter>
- CoreGraphics event taps: <https://developer.apple.com/documentation/coregraphics/cgevent/tapcreate%28tap%3Aplace%3Aoptions%3Aeventsofinterest%3Acallback%3Auserinfo%3A%29>
- CoreGraphics event-source Unix PID field: <https://developer.apple.com/documentation/coregraphics/cgeventfield/eventsourceunixprocessid>
- `CGEventSource.userData`: <https://developer.apple.com/documentation/coregraphics/cgeventsource/userdata>
- Apple deployment guide, Privacy Preferences Policy Control payload: <https://support.apple.com/guide/deployment/dep38df53c2a/web>
- Allow accessibility apps to access your Mac: <https://support.apple.com/guide/mac-help/-mh43185/mac>
- Control access to input monitoring: <https://support.apple.com/guide/mac-help/control-access-to-input-monitoring-on-mac-mchl4cedafb6/mac>
- Control access to screen and system audio recording: <https://support.apple.com/guide/mac-help/control-access-to-screen-and-system-audio-recording-on-mac-mchld6aa7d23/mac>

## Pasteboard and filesystem

- `NSPasteboard.init(name:)` and pasteboard names: <https://developer.apple.com/documentation/appkit/nspasteboard/init%28name%3A%29>
- `NSText.paste(_:)` uses the general pasteboard: <https://developer.apple.com/documentation/appkit/nstext/paste%28_%3A%29>
- Pasteboard access behavior: <https://developer.apple.com/documentation/appkit/nspasteboard/accessbehavior-swift.enum/alwaysdeny>
- Apple Authorization guide, BSD permissions and ACLs: <https://developer.apple.com/library/archive/documentation/Security/Conceptual/AuthenticationAndAuthorizationGuide/Permissions/Permissions.html>
- File-system programming guide, file coordination: <https://developer.apple.com/library/archive/documentation/FileManagement/Conceptual/FileSystemProgrammingGuide/FileCoordinators/FileCoordinators.html>
- FSEvents programming guide: <https://developer.apple.com/library/archive/documentation/Darwin/Conceptual/FSEvents_ProgGuide/UsingtheFSEventsFramework/UsingtheFSEventsFramework.html>
- App Sandbox: <https://developer.apple.com/documentation/security/protecting-user-data-with-app-sandbox>

## Services, stronger isolation, and local manual pages

- Apple daemon and agent guidance: <https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/DesigningDaemons.html>
- Apple launchd job construction: <https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html>
- EndpointSecurity overview/sample: <https://developer.apple.com/documentation/endpointsecurity/monitoring-system-events-with-endpoint-security>
- Apple Virtualization framework, macOS guests: <https://developer.apple.com/documentation/virtualization/virtualize-macos-on-a-mac>
- Docker Desktop container isolation: <https://docs.docker.com/security/faqs/containers/>
- macOS `flock(2)`: <https://keith.github.io/xcode-man-pages/flock.2.html>
- macOS `lockf(1)`: <https://keith.github.io/xcode-man-pages/lockf.1.html>
- macOS extended attributes `xattr(1)`: <https://keith.github.io/xcode-man-pages/xattr.1.html>
- macOS `script(1)`: <https://keith.github.io/xcode-man-pages/script.1.html>
- macOS sandbox execution tool `sandbox-exec(1)`: <https://keith.github.io/xcode-man-pages/sandbox-exec.1.html>
- macOS `pf.conf(5)`: <https://keith.github.io/xcode-man-pages/pf.conf.5.html>
- macOS clone/copy-on-write primitives: <https://keith.github.io/xcode-man-pages/clonefile.2.html>

Local installation should also read the host's matching `man` pages because
behavior can change with the installed macOS release.

## Agentastic

- Agentastic system `dev` interface, terminal IDs, JSON-RPC and Unix socket:
  <https://www.agentastic.dev/docs/reference/dev-system>
- Agent-specific terminals: <https://www.agentastic.dev/docs/features/terminal>
- Agentastic worktree/container overview: <https://www.agentastic.dev/>

The documented system CLI is the supported Sector 9/Sector 10 integration
surface. A `dev send` may occur only after the existing AEN, Sector 9, and
Sector 10 gates admit it. Terminal discovery and raw-socket reachability remain
nonauthority; Sector 10 never writes the raw socket directly.

## Transactions, leases, locks, and deadlock avoidance

- SQLite transactions: <https://www.sqlite.org/lang_transaction.html>
- SQLite isolation and serializable transactions: <https://www.sqlite.org/isolation.html>
- SQLite write-ahead logging: <https://www.sqlite.org/wal.html>
- Google, *The Chubby Lock Service for Loosely-Coupled Distributed Systems*:
  <https://research.google/pubs/the-chubby-lock-service-for-loosely-coupled-distributed-systems/>
- etcd API guarantees and transactions: <https://etcd.io/docs/v3.6/learning/api_guarantees/>
- etcd v3 API, transactions and leases: <https://etcd.io/docs/v3.6/learning/api/>
- Apache ZooKeeper recipes for locks, queues and recoverable errors:
  <https://zookeeper.apache.org/doc/current/recipes.html>
- PostgreSQL explicit locking and deadlocks:
  <https://www.postgresql.org/docs/current/explicit-locking.html>
- Linux kernel wound/wait mutex design: <https://docs.kernel.org/locking/ww-mutex-design.html>

These sources support the package's transactional CAS, actual post-commit
fence/lease, complete resource-set acquisition, deterministic ordering,
idempotency, bounded queue and explicit recovery design. Sector 10 does not
claim protocol equivalence with Chubby, etcd or ZooKeeper and does not add
their network services.

## Git and shell/container boundaries

- Git worktrees: <https://git-scm.com/docs/git-worktree>
- Git atomic ref updates and compare/verify operations:
  <https://git-scm.com/docs/git-update-ref>
- Git commit pathspec semantics: <https://git-scm.com/docs/git-commit>
- Bash restricted shell behavior and limitations:
  <https://www.gnu.org/software/bash/manual/html_node/The-Restricted-Shell.html>
- Docker bind mounts: <https://docs.docker.com/engine/storage/bind-mounts/>
- Docker resource constraints: <https://docs.docker.com/engine/containers/resource_constraints/>
- Docker default seccomp profile: <https://docs.docker.com/engine/security/seccomp/>
- Docker daemon attack surface: <https://docs.docker.com/engine/security/#docker-daemon-attack-surface>

Git documentation supports the distinction among worktree files, the shared
repository/index and ref mutation. Bash documents restricted mode as command
behavior rather than a complete security boundary. Docker documents that bind
mounts grant host-file access and that daemon/socket access is privileged;
therefore optional build containers need narrow mounts and cannot replace the
native GUI custody model.
