#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .work
python="${SCULPT_PYTHON:-python3}"
compiler="${CXX:-c++}"
"$python" -B tools/prepare.py
"$compiler" -std=c++20 -O3 -march=native -Wall -Wextra tools/sculpt.cpp -o .work/sculpt
"$compiler" -std=c++20 -O3 -march=native -Wall -Wextra -pthread tools/bake.cpp -o .work/bake
.work/sculpt
node tools/reduce.mjs
count=$(node -p "require('./.work/parts.json').length")
.work/bake fine "$count"
.work/bake light "$count"
node tools/pack.mjs
node tools/contacts.mjs
node tools/bundle.mjs
