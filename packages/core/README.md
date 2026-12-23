# Shared Blood runtime

These are the source files for the SDK transport, response decoders, error handling, authorization and protocol implementations. Edit them here. The SDK generator includes only the modules a service needs.

During packaging, the generator combines those modules into one runtime file in each service's namespace. A service fetched by Git path can therefore run without access to another directory in the repository. Each service declares its first-party Blood dependencies in its own manifest. There is no separate core package to install.

The namespaced packages have distinct client types and transport layers. An app using multiple services can provide a shared Blood HTTP client to their BloodHttp layers. The Modal client uses Blood gRPC instead.

The compact selection workflow emits the same runtime under the sdk namespace. Its optional libcurl adapter is available only through that workflow.
