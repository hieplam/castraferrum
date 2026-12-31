// .github/workflows/ci-red-issue.yml opens an issue that an agent with full permissions reads. So its limits are checked here: what starts
// it, what it may write, and that no text of a pull request reaches it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8');
const workflow = read('ci-red-issue.yml');
const block = (key: string) => new RegExp(`^${key}:\\n((?: .*\\n)+)`, 'm').exec(workflow)![1]!;

describe('ci-red-issue.yml', () => {
  it('starts only when the workflow ci ends', () => {
    expect([...block('on').matchAll(/^ {2}(\w+):/gm)].map((m) => m[1])).toEqual(['workflow_run']);
    const watched = /workflows: \[(.*)\]/.exec(block('on'))![1];
    expect(watched).toBe(/^name: (.*)$/m.exec(read('ci.yml'))![1]); // GitHub matches the name: a renamed ci would end the issues in silence
  });

  it('counts only a failed push to the default branch', () => {
    const condition = /^ {4}if: >-\n((?: {6}.*\n)+)/m.exec(workflow)![1]!.trim().split(/\s*&&\s*/);
    expect(condition).toEqual([
      "github.event.workflow_run.conclusion == 'failure'",
      "github.event.workflow_run.event == 'push'", // a fork can name its branch main, but it cannot push here
      'github.event.workflow_run.head_branch == github.event.repository.default_branch',
    ]);
  });

  it('writes issues and nothing else, and runs no code of the repository', () => {
    expect(block('permissions').trim().split(/\s*\n\s*/)).toEqual(['actions: read', 'issues: write']);
    expect(workflow).not.toMatch(/secrets\.|uses:/);
  });

  it('puts no event text into the shell script', () => {
    const script = workflow.slice(workflow.indexOf('run: |'));
    expect(script).not.toContain('${{');
  });
});
