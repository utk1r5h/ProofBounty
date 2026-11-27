"""Compile with the project's pinned Solidity compiler."""
import json
import subprocess
import tempfile

from .settings import BUILD, ROOT


def compile_contract():
    source = ROOT / "contracts" / "ProofBounty.sol"
    compiler = ROOT / "node_modules" / "solc" / "solc.js"
    if not compiler.is_file():
        raise RuntimeError("Run npm ci to install the pinned Solidity compiler.")

    settings = {
        "language": "Solidity",
        "sources": {source.name: {"content": source.read_text()}},
        "settings": {
            "evmVersion": "cancun",
            "optimizer": {"enabled": True, "runs": 200},
            "outputSelection": {"*": {"*": ["abi", "evm.bytecode.object"]}},
        },
    }
    # A file lets solcjs finish writing the entire result before it exits.
    with tempfile.TemporaryFile(mode="w+t", encoding="utf-8") as output:
        subprocess.run(
            ["node", str(compiler), "--standard-json"],
            input=json.dumps(settings), text=True, stdout=output, check=True,
        )
        output.seek(0)
        raw = output.read()

    result = json.loads(raw[raw.index("{"):])
    errors = [entry["formattedMessage"] for entry in result.get("errors", [])
              if entry["severity"] == "error"]
    if errors:
        raise RuntimeError("\n".join(errors))

    contract = result["contracts"][source.name]["ProofBounty"]
    return {"abi": contract["abi"], "bytecode": "0x" + contract["evm"]["bytecode"]["object"]}


if __name__ == "__main__":
    BUILD.mkdir(exist_ok=True)
    (BUILD / "ProofBounty.json").write_text(json.dumps(compile_contract(), indent=2) + "\n")
    print("Compiled contracts/ProofBounty.sol into build/ProofBounty.json")
