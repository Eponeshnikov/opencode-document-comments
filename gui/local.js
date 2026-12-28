// Desktop relocates the GUI into the package cache. Pass bundled Python source
// as one argv entry. All requests (including paths and audio) travel over stdin.
const helpers = require("./helpers")
const launch = [
    'python="$HOME/.local/share/opencode-document-comments/venv/bin/python"',
    'if [ ! -x "$python" ]; then python="$HOME/.pyenv/shims/python3"; fi',
    'if [ ! -x "$python" ]; then python=python3; fi',
    'exec "$python" "$@"'
].join("\n")

function run(process, helper, stdin, timeout, ...args) {
    return process.RunAsync({
        program:"/bin/sh",cwd:"/",timeout,stdin,
        args:["-c",launch,"document-comments","-B","-c",helpers[helper],...args],
        env:{PYTHONSAFEPATH:"1",PYTHONUTF8:"1"}
    })
}
module.exports = {run}
