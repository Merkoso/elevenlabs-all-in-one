// Opt out before the CLI starts, including on an existing installation.
process.env.NEXT_TELEMETRY_DISABLED = '1'
require('next/dist/bin/next')
