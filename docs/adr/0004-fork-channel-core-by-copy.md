# Fork channel-core into this repo by copy

Gateway lives in `xizhou/circle` and must not be a Pi extension. The existing Feishu Channel, runners, and session pool in `pi-channels` are the implementation to start from.

Copy `@circle/channel-core` and the Feishu Channel into this repo, then strip the Pi-extension host. Do not path-depend or submodule the old repo: Circle’s host inversion would otherwise keep shipping inside an extension package.

Consequence: the copy will drift from `pi-channels`. That is accepted; Circle is the production host after the copy.
