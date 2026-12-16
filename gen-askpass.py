# Regenerates src/askpassScript.ts from askpass/*:  python3 gen-askpass.py
import json
cmd = open("askpass/askpass.cmd").read().replace("\r\n", "\n").replace("\n", "\r\n"); sh = open("askpass/askpass.sh").read()
open("src/askpassScript.ts", "w").write("// Generated from askpass/askpass.cmd and askpass.sh by gen-askpass.py. Do not edit.\nexport const ASKPASS_CMD = %s\nexport const ASKPASS_SH = %s\n" % (json.dumps(cmd), json.dumps(sh)))
