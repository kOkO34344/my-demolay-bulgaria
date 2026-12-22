# Sourced by every script that runs the Supabase CLI against a LOCAL stack.
# The CLI refuses to parse supabase/config.jsonc while an env(...) reference of an enabled auth hook is unset, so the
# two hook secrets are always exported here. They are the fake values of supabase/functions/.env.example, on purpose
# not taken from the caller's environment: GoTrue and the functions of a local stack must agree, and a real secret
# must never reach a local container.
_dm_example="${ROOT:?}/supabase/functions/.env.example"
_dm_example_value() { sed -n "s/^$1=//p" "$_dm_example" | head -n 1; }
SEND_EMAIL_HOOK_SECRET="$(_dm_example_value SEND_EMAIL_HOOK_SECRET)"
SEND_SMS_HOOK_SECRET="$(_dm_example_value SEND_SMS_HOOK_SECRET)"
export SEND_EMAIL_HOOK_SECRET SEND_SMS_HOOK_SECRET
