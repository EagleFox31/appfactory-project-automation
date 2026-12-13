"""Exercise the exact embedded release step, not a duplicate verifier.

Only called on a disposable Windows CI runner. The MSI is never installed.
The certificate pin is deliberately synthetic; no production signing secrets.
"""
from pathlib import Path
import os
import subprocess
import sys
import tempfile

import yaml


def main():
    msi = Path(sys.argv[1]).resolve(strict=True)
    workflow = Path(".github/workflows/release-tauri-desktop.yml")
    data = yaml.safe_load(workflow.read_text(encoding="utf-8"))
    steps = data["jobs"]["build"]["steps"]
    gate, = [step for step in steps if step.get("id") == "authenticode"]
    with tempfile.TemporaryDirectory() as root:
        path = Path(root)
        script = path / "verify.ps1"
        script.write_text(gate["run"], encoding="utf-8")
        output = path / "output.txt"
        output.touch()
        env = dict(os.environ, MSI_PATH=str(msi),
                   EXPECTED_SIGNER="a" * 64, GITHUB_OUTPUT=str(output))
        run = subprocess.run(
            ["pwsh", "-NoProfile", "-NonInteractive", "-File", str(script)],
            env=env, capture_output=True, text=True, timeout=30
        )
        log = run.stdout + run.stderr
        print(log)
        if run.returncode == 0:
            raise RuntimeError("Unsigned MSI was incorrectly accepted")
        if "A trusted, timestamped Authenticode signature is required" not in log:
            raise RuntimeError("Rejected for an unexpected reason")
        if output.read_text(encoding="utf-8"):
            raise RuntimeError("Rejected MSI emitted verification outputs")
        print("AUTHENTICODE_NEGATIVE_OK unsigned_rejected=true outputs_empty=true")


if __name__ == "__main__":
    main()
