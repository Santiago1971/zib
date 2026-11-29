// Calls the Worker's own issueChallenge/verifyPow. stdin: {op, bits, challenge?, nonce?, body?}.
import path from 'node:path'; import { pathToFileURL } from 'node:url';
const web = process.env.ZIB_WEB_DIR || '/workspace/zib-v2';
const W = await import(pathToFileURL(path.join(web, 'worker/worker.js')));
let input = ''; for await (const c of process.stdin) input += c;
const a = JSON.parse(input), SECRET = 'pytest-only';
if (a.op === 'issue') process.stdout.write(JSON.stringify(await W.issueChallenge(SECRET, Date.now(), a.bits)));
else process.stdout.write(JSON.stringify({ result: await W.verifyPow(SECRET, a.challenge, a.nonce, new TextEncoder().encode(a.body), Date.now(), a.bits) }));
