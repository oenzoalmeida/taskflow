import { readFileSync } from 'node:fs';
import { analyze } from './critical-path.mjs';

function main() {
  if (process.argv.length !== 3) throw new Error('usage: node planning/cli.mjs <tasks.json>');
  let input;
  try {
    input = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  } catch {
    throw new Error('unable to read a valid JSON task file');
  }
  console.log(JSON.stringify(analyze(input?.tasks), null, 2));
}

try {
  main();
} catch (error) {
  console.error('TaskFlow Planner: ' + error.message);
  process.exitCode = 2;
}
