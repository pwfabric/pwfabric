"""Offline checks for a proposed wire format and one illustrative host catalog.
Never imports a package or executes a guest. This is not a security enforcement point.
"""
import json
from pathlib import Path
from copy import deepcopy
from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parent
def load(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))

validators = {}
for schema in sorted((ROOT / "schemas").glob("*.schema.json")):
    document = load(schema)
    Draft202012Validator.check_schema(document)
    validators[schema.name.split(".")[0]] = Draft202012Validator(document)

fixtures = {k: load(f"examples/{k}.json") for k in
            ("request", "policy", "evaluate", "result", "fault", "view")}

# Fixed observations for this example, separate from the policy under test.
observed = dict(app="catalog", pack="@example/quantity", version="1.2.0",
                source="sha256:"+"a"*64, closure="sha256:"+"b"*64,
                artifact="sha256:"+"c"*64, placement="item_42")
operations = {"quantity_read":"read", "quantity_set":"ui", "quantity_hint":"read"}

def tree_error(node, grants, depth=1, count=None):
    if count is None:
        count = [0]
    count[0] += 1
    if depth > 6 or count[0] > 64:
        return "limit"
    if node["kind"] == "control":
        name = node["action"]
        if name not in grants or operations.get(name) != "ui":
            return "control"
    for child in node.get("children", []):
        reason = tree_error(child, grants, depth+1, count)
        if reason:
            return reason

def decide(f):
    for key, obj in f.items():
        if not validators.get(key, validators["message"]).is_valid(obj):
            return "schema"
    req, pol = f["request"], f["policy"]
    if pol["mode"] == "blocked":
        return "blocked"
    if pol["epoch"] != 8:
        return "epoch"
    if pol["identity"] != observed:
        return "identity"
    for k, val in (("kind","block"),("atom","quantity_card"),("profile","compute-js/1")):
        if req[k] != val or pol[k] != val:
            return "binding"
    required, optional, grants = map(set, (req["required"],req["optional"],pol["grants"]))
    if required & optional:
        return "overlap"
    if grants - ((required | optional) & operations.keys()):
        return "extraneous"
    if required - grants:
        return "missing"
    for key in ("evaluate","result","fault"):
        msg = f[key]
        if msg["type"] != key or msg["call"] != "c_7" or msg["revision"] != 12:
            return "correlation"
    data = f["evaluate"]["input"]
    if set(data) != {"quantity"} or data["quantity"] not in (50,100,250):
        return "projection"
    output = f["result"]["output"]
    if output["kind"] != "text":
        return "output"
    return tree_error(f["view"],grants) or "allow"

def check(label, data, expected):
    result = decide(data)
    if result != expected:
        raise ValueError(f"{label}: expected {expected}, observed {result}")
    print(f"PASS  {label:36} {result}")

check("baseline",fixtures,"allow")
cases = load("examples/cases.json")
for i, (target, path, value, expected) in enumerate(cases,1):
    sample = deepcopy(fixtures)
    current = sample[target]
    *parts, key = path[1:].split("/")
    for part in parts:
        current = current[int(part)] if isinstance(current,list) else current[part]
    current[key] = value
    check(f"{i:02} {target}{path}", sample, expected)

def stack(children):
    return {"kind":"stack","children":children}
text = {"kind":"text","text":"x"}
view = text
for _ in range(5):
    view = stack([view])
check("depth 6",dict(fixtures,view=view),"allow")
check("depth 7",dict(fixtures,view=stack([view])),"limit")
view = stack([stack([text]*15)]*3 + [stack([text]*14)])
check("64 nodes",dict(fixtures,view=view),"allow")
view["children"][-1]["children"].append(text)
check("65 nodes",dict(fixtures,view=view),"limit")
print(f"{len(validators)} schemas, {len(cases)+5} design cases. Runtime isolation NOT tested.")
