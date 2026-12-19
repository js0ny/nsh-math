{
  description = "Standalone nshm LaTeX math renderer for nsh TextView.renderMath";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    nsh = {
      url = "github:js0ny/nsh.nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    {
      self,
      nixpkgs,
      nsh,
    }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f system nixpkgs.legacyPackages.${system});
    in
    {
      devShells = forAllSystems (
        system: pkgs:
        let
          isLinux = pkgs.stdenv.hostPlatform.isLinux;
          nshPkg = nsh.packages.${system}.default.override {
            withWeb = true;
          };
          linuxRuntimeLibs = nshPkg.buildInputs ++ nshPkg.runtimeDependencies;
        in
        {
          default = pkgs.mkShell {
            packages =
              with pkgs;
              [
                cargo
                rustc
                rustfmt
                clippy
                pkg-config

                # Web target
                lld
                wasm-pack
                # Match nsh-gpu's exact wasm-bindgen version in nsh's generated workspace.
                wasm-bindgen-cli_0_2_129
              ]
              ++ lib.optional isLinux nshPkg;

            # Otherwise cc-rs uses the host CC and AR for zstd-sys, even on wasm32.
            CC_wasm32_unknown_unknown = pkgs.lib.getExe' pkgs.llvmPackages.clang-unwrapped "clang";
            AR_wasm32_unknown_unknown = pkgs.lib.getExe' pkgs.llvmPackages.llvm "llvm-ar";

            buildInputs = pkgs.lib.optionals isLinux nshPkg.buildInputs;

            shellHook = pkgs.lib.optionalString isLinux ''
              # Expose GTK4/GL/Vulkan/Wayland libs from nsh.nix for locally compiled nshm hosts.
              export LD_LIBRARY_PATH="${pkgs.lib.makeLibraryPath linuxRuntimeLibs}:/run/opengl-driver/lib''${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
            '';
          };
        }
      );
    };
}
