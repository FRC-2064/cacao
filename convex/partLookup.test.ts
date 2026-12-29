/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import schema from './schema';
import { api } from './_generated/api';
import { classifyLookupTarget, resolvePart } from './partLookup';

const modules = import.meta.glob('./**/*.ts');
const GOOGLE = 'https://accounts.google.com';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('classifyLookupTarget', () => {
  test('classifies supported SKUs and allowlisted vendor URLs while rejecting unknown hosts', () => {
    expect(classifyLookupTarget({ sku: 'WCP-0914' })).toEqual({
      vendor: 'wcp',
      sku: 'WCP-0914',
      handle: 'wcp-0914'
    });
    expect(classifyLookupTarget({ sku: 'REV-21-1652' })).toEqual({
      vendor: 'rev',
      sku: 'REV-21-1652',
      handle: 'rev-21-1652',
      canonicalUrl: 'https://www.revrobotics.com/rev-21-1652/'
    });
    expect(classifyLookupTarget({ sku: 'am-3104' })).toEqual({
      vendor: 'andymark',
      sku: 'am-3104'
    });
    expect(classifyLookupTarget({ sku: 'TTB-0001' })).toEqual({
      vendor: 'thriftybot',
      sku: 'TTB-0001'
    });
    expect(classifyLookupTarget({ url: 'https://169.254.169.254/latest/meta-data/' })).toBeNull();
    expect(classifyLookupTarget({ url: 'https://evil.example/products/wcp-0914' })).toBeNull();
  });
});

describe('resolvePart', () => {
  test('parses WCP product JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            product: {
              title: '.500" OD x .159" ID Rounded Hex Stock (36")',
              handle: 'wcp-0914',
              variants: [{ sku: 'WCP-0914', price: '24.99', title: 'Default Title' }]
            }
          }),
          { status: 200 }
        )
      )
    );
    expect(await resolvePart({ sku: 'WCP-0914' })).toEqual({
      ok: true,
      title: '.500" OD x .159" ID Rounded Hex Stock (36")',
      vendor: 'West Coast Products',
      partNumber: 'WCP-0914',
      unitCents: 2499,
      itemLink: 'https://wcproducts.com/products/wcp-0914'
    });
  });

  test('parses REV Robotics OpenGraph metadata', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          '<html><head><meta property="og:title" content="NEO Vortex &amp; Flex" /><meta property="product:price:amount" content="90" /></head></html>',
          { status: 200 }
        )
      )
    );
    expect(await resolvePart({ sku: 'REV-21-1652' })).toEqual({
      ok: true,
      title: 'NEO Vortex & Flex',
      vendor: 'REV Robotics',
      partNumber: 'REV-21-1652',
      unitCents: 9000,
      itemLink: 'https://www.revrobotics.com/rev-21-1652/'
    });
  });

  test('parses AndyMark Shopify predictive search', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            resources: {
              results: {
                products: [
                  {
                    title: 'NeveRest Motor Only',
                    price: '9.00',
                    handle: 'neverest-series-motor-only',
                    url: '/products/neverest-series-motor-only?variant=123'
                  }
                ]
              }
            }
          }),
          { status: 200 }
        )
      )
    );
    expect(await resolvePart({ sku: 'am-3104' })).toEqual({
      ok: true,
      title: 'NeveRest Motor Only',
      vendor: 'AndyMark',
      partNumber: 'am-3104',
      unitCents: 900,
      itemLink: 'https://andymark.com/products/neverest-series-motor-only'
    });
  });
});

describe('lookupParts action auth gate', () => {
  test('blocks anonymous and viewer callers while allowing approved writers', async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      await ctx.db.insert('users', {
        tokenIdentifier: `${GOOGLE}|viewer`,
        role: 'viewer',
        requested: false
      });
      await ctx.db.insert('users', {
        tokenIdentifier: `${GOOGLE}|student`,
        role: 'student',
        requested: false,
        firstName: 'Sam',
        lastInitial: 'L'
      });
    });

    await expect(
      t.action(api.partLookup.lookupParts, { queries: [{ sku: 'WCP-0914' }] })
    ).rejects.toThrow('Not signed in.');

    const viewer = t.withIdentity({ tokenIdentifier: `${GOOGLE}|viewer` });
    await expect(
      viewer.action(api.partLookup.lookupParts, { queries: [{ sku: 'WCP-0914' }] })
    ).rejects.toThrow('Viewer accounts cannot make changes.');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            product: {
              title: 'Rounded Hex Stock',
              handle: 'wcp-0914',
              variants: [{ sku: 'WCP-0914', price: '24.99', title: 'Default Title' }]
            }
          }),
          { status: 200 }
        )
      )
    );
    const student = t.withIdentity({ tokenIdentifier: `${GOOGLE}|student` });
    const res = await student.action(api.partLookup.lookupParts, {
      queries: [{ sku: 'WCP-0914' }]
    });
    expect(res).toMatchObject([
      { ok: true, title: 'Rounded Hex Stock', vendor: 'West Coast Products', unitCents: 2499 }
    ]);
  });
});
