#!/usr/bin/env node
import { PROTOCOL, STATUS } from './constants.mjs';
import { isDispatchable, isCompileReady, isLaneAddressed, isForum } from './dispatch.mjs';
import { CLI_ALLOWED_KEYS, parseStrictJson } from './parse.mjs';
import { projectFor } from './projection.mjs';

const [command, ...rest] = process.argv.slice(2);

function print(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function parseItem(text) {
  return parseStrictJson(text || '{}', { allowed: CLI_ALLOWED_KEYS });
}

if (command === 'status') {
  print({ protocol: PROTOCOL, status: STATUS, forumDispatchable: false, fourthBus: false, aenFromVisibility: false });
} else if (command === 'dispatch-check') {
  const item = parseItem(rest[0] || '{}');
  print({
    forum: isForum(item),
    compile_ready: isCompileReady(item),
    lane_addressed: isLaneAddressed(item),
    dispatchable: isDispatchable(item)
  });
} else if (command === 'project') {
  const viewer = rest[0] && rest[0] !== '-' ? rest[0] : null;
  const item = parseItem(rest[1] || '{}');
  print(projectFor(viewer, item));
} else {
  print({ protocol: PROTOCOL, status: STATUS, usage: 'agng-cosmos-il status | dispatch-check <json> | project <lane|-> <json>' });
  if (command && command !== 'help') process.exitCode = 2;
}
