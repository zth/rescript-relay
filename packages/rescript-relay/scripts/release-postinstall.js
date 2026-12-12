/**
 * release-postinstall.js
 *
 * This script is bundled with the `npm` package and executed on release.
 * Since we have a 'fat' NPM package (with all platform binaries bundled),
 * this postinstall script extracts them and puts the current platform's
 * bits in the right place.
 */

var path = require("path");
var cp = require("child_process");
var fs = require("fs");
var platform = process.platform;

function getRelayCompilerPlatformSuffix() {
  if (process.platform === "win32") {
    return "win-x64";
  } else if (process.platform === "darwin" && process.arch === "x64") {
    return "macos-x64";
  } else if (process.platform === "darwin" && process.arch === "arm64") {
    return "macos-arm64";
  } else if (process.platform === "linux" && process.arch === "x64") {
    // Like upstream Relay, use static musl on both glibc and musl distributions.
    // Retain the existing linux-musl artifact name for now.
    return "linux-musl";
  }

  throw new Error(
    "rescript-relay: no compiler is bundled for " + process.platform + "/" + process.arch
  );
}

/**
 * Since os.arch returns node binary's target arch, not
 * the system arch.
 * Credits: https://github.com/feross/arch/blob/af080ff61346315559451715c5393d8e86a6d33c/index.js#L10-L58
 */

function ppxArch() {
  if (platform === "darwin" && process.arch === "arm64") {
    return "arm64";
  }

  /**
   * The running binary is 64-bit, so the OS is clearly 64-bit.
   */
  if (process.arch === "x64") {
    return "x64";
  }

  /**
   * All recent versions of Mac OS are 64-bit.
   */
  if (process.platform === "darwin") {
    return "x64";
  }

  /**
   * On Windows, the most reliable way to detect a 64-bit OS from within a 32-bit
   * app is based on the presence of a WOW64 file: %SystemRoot%\SysNative.
   * See: https://twitter.com/feross/status/776949077208510464
   */
  if (process.platform === "win32") {
    var useEnv = false;
    try {
      useEnv = !!(
        process.env.SYSTEMROOT && fs.statSync(process.env.SYSTEMROOT)
      );
    } catch (err) {}

    var sysRoot = useEnv ? process.env.SYSTEMROOT : "C:\\Windows";

    // If %SystemRoot%\SysNative exists, we are in a WOW64 FS Redirected application.
    var isWOW64 = false;
    try {
      isWOW64 = !!fs.statSync(path.join(sysRoot, "sysnative"));
    } catch (err) {}

    return isWOW64 ? "x64" : "x86";
  }

  /**
   * On Linux, use the `getconf` command to get the architecture.
   */
  if (process.platform === "linux") {
    var output = cp.execSync("getconf LONG_BIT", { encoding: "utf8" });
    return output === "64\n" ? "x64" : "x86";
  }

  /**
   * If none of the above, assume the architecture is 32-bit.
   */
  return "x86";
}

function copyPlatformBinaries(platform) {
  // Reject unsupported targets before copying any binaries.
  var platformSuffix = getRelayCompilerPlatformSuffix();

  /**
   * Copy the PPX
   */
  const ppxFinalFilename = platform === "windows-latest" ? "ppx.exe" : "ppx";
  const ppxFinalPath = path.join(__dirname, ppxFinalFilename);

  if (!fs.existsSync(ppxFinalPath)) {
    fs.copyFileSync(path.join(__dirname, "ppx-" + platform), ppxFinalPath);
  }
  fs.chmodSync(ppxFinalPath, 0o777);

  /**
   * Copy the Relay compiler
   */

  const rescriptRelayCompilerFinalPath = path.join(
    __dirname,
    "rescript-relay-compiler.exe"
  );

  if (!fs.existsSync(rescriptRelayCompilerFinalPath)) {
    fs.copyFileSync(
      path.join(
        __dirname,
        "relay-compiler-" + platformSuffix,
        platformSuffix === "win-x64" ? "relay.exe" : "relay"
      ),
      rescriptRelayCompilerFinalPath
    );
  }
  fs.chmodSync(rescriptRelayCompilerFinalPath, 0o777);

  // Exercise the OS loader now, rather than failing on the first compilation.
  // --version does not load a consumer project or require Watchman.
  // Check existing executables too, so install retries cannot bypass validation.
  var result = cp.spawnSync(rescriptRelayCompilerFinalPath, ["--version"], {
    encoding: "utf8",
    timeout: 10000,
    maxBuffer: 64 * 1024,
  });
  if (result.error || result.signal || result.status !== 0) {
    var details = [
      result.error && result.error.message,
      result.signal && "signal: " + result.signal,
      "exit status: " + result.status,
      result.stderr && result.stderr.trim(),
      result.stdout && result.stdout.trim(),
    ].filter(Boolean).join("\n");
    throw new Error(
      "rescript-relay: the bundled Relay compiler (" + platformSuffix +
      ") cannot run on " + process.platform + "/" + process.arch + ".\n" +
      "Installation stopped before removing the bundled binaries.\n" +
      "Check OS/CPU compatibility, executable permissions and the diagnostics below. " +
      "The Linux x64 compiler is statically linked and does not require system " +
      "musl or OpenSSL libraries.\n" +
      "Compiler: " + rescriptRelayCompilerFinalPath + "\n" + details
    );
  }
}

function unlinkIfNotExistsSync(path) {
  if (fs.existsSync(path)) {
    fs.unlinkSync(path);
  }
}

function removeInitialBinaries() {
  unlinkIfNotExistsSync(path.join(__dirname, "ppx-macos-arm64"));
  unlinkIfNotExistsSync(path.join(__dirname, "ppx-macos-latest"));
  unlinkIfNotExistsSync(path.join(__dirname, "ppx-windows-latest"));
  unlinkIfNotExistsSync(path.join(__dirname, "ppx-linux"));
  fs.rmSync(path.join(__dirname, "relay-compiler-macos-x64"), {
    recursive: true,
    force: true,
  });
  fs.rmSync(path.join(__dirname, "relay-compiler-macos-arm64"), {
    recursive: true,
    force: true,
  });
  fs.rmSync(path.join(__dirname, "relay-compiler-linux-musl"), {
    recursive: true,
    force: true,
  });
  fs.rmSync(path.join(__dirname, "relay-compiler-win-x64"), {
    recursive: true,
    force: true,
  });
}

switch (platform) {
  case "win32": {
    if (ppxArch() !== "x64") {
      console.warn("error: x86 is currently not supported on Windows");
      process.exit(1);
    }
    copyPlatformBinaries("windows-latest");
    break;
  }
  case "linux":
    copyPlatformBinaries(platform);
    break;
  case "darwin": {
    if (ppxArch() === "arm64") {
      copyPlatformBinaries("macos-arm64");
    } else {
      copyPlatformBinaries("macos-latest");
    }
    break;
  }
  default:
    console.warn("error: no release built for the " + platform + " platform");
    process.exit(1);
}

removeInitialBinaries();
