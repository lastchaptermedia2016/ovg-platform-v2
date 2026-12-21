// The embed loader must never write caller input into the script as raw text.
import { describe, it, expect } from 'vitest';
import { GET } from '../route';

async function loader(query: string): Promise<string> {
  const res = await GET(new Request(`http://localhost/widget/embed${query}`));
  return res.text();
}

describe('GET /widget/embed', () => {
  it('returns the console error script when the tenant is missing', async () => {
    expect(await loader('')).toContain('Missing tenant ID');
  });

  it('refuses a tenant id carrying a quote or script, and never echoes it', async () => {
    const payload = `x";alert(1);//`;
    const body = await loader(`?tenant=${encodeURIComponent(payload)}`);
    expect(body).toContain('Missing tenant ID');
    expect(body).not.toContain('alert(1)');
  });

  it('writes a valid tenant as a JSON string literal', async () => {
    const body = await loader('?tenant=levers-and-locks');
    expect(body).toMatch(/iframe\.src = "[^"]*\/widget\/levers-and-locks";/);
  });
});
