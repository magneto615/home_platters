#!/bin/bash
# Run SQL on the live Supabase database through the Management API.
# usage: scripts/sql.sh "select 1"
# In the cloud environment the network proxy adds the Supabase token; nothing secret is stored here.
set -e
body=$(python3 -c 'import json,sys; print(json.dumps({"query": sys.argv[1]}))' "$1")
curl -s -X POST https://api.supabase.com/v1/projects/hjqsqwgjycryprpvxedo/database/query \
  -H "Content-Type: application/json" --data "$body"
echo
