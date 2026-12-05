import {
  candidatePrior,
  candidatesFromUrls,
  mergeCoverCandidates,
  rankCoverCandidates,
} from '../src/adapters/covers';
import type { CoverCandidate } from '../src/adapters/types';

function candidate(overrides: Partial<CoverCandidate> = {}): CoverCandidate {
  return {
    url: 'https://shop.example.com/cover.jpg',
    source: 'shop.example.com',
    position: 0,
    ...overrides,
  };
}

describe('cover candidates', () => {
  it('deduplicates by URL when merging providers', () => {
    const first = candidate({ url: 'https://a.example.com/cover.jpg', prior: 2 });
    const duplicate = candidate({ url: 'https://a.example.com/cover.jpg', prior: 99 });
    const second = candidate({ url: 'https://b.example.com/cover.jpg' });

    expect(mergeCoverCandidates([first], [duplicate, second])).toEqual([first, second]);
  });

  it('keeps the BGG master image when the same picture arrives as a thumbnail', () => {
    const thumbnail = candidate({
      url: 'https://cf.geekdo-images.com/abc__small/img/def=/fit-in/200x150/filters:strip_icc()/pic123.jpg',
      prior: 8,
    });
    const master = candidate({
      url: 'https://cf.geekdo-images.com/abc__original/img/def=/0x0/filters:format(jpeg)/pic123.jpg',
      prior: 8,
    });

    expect(mergeCoverCandidates([thumbnail], [master])).toEqual([master]);
  });

  it('creates candidates with a provider prior and skips invalid URLs', () => {
    const result = candidatesFromUrls(
      ['https://shop.example.com/front.jpg', 'javascript:alert(1)', undefined],
      'shop.example.com',
      (_url, index) => index + 1,
    );

    expect(result).toEqual([
      {
        url: 'https://shop.example.com/front.jpg',
        source: 'shop.example.com',
        position: 0,
        prior: 1,
      },
    ]);
  });

  it('scores earlier, larger images above later thumbnails', () => {
    const first = candidate({ position: 0, url: 'https://shop.example.com/large.jpg' });
    const later = candidate({ position: 4, url: 'https://shop.example.com/thumb.jpg' });

    expect(candidatePrior(first)).toBeGreaterThan(candidatePrior(later));
  });

  it('adds the provider prior without inspecting provider-specific URL words', () => {
    const plain = candidate({ prior: 0 });
    const hinted = candidate({ prior: 20 });

    expect(candidatePrior(hinted) - candidatePrior(plain)).toBe(20);
    // Without a prior, a Devir-style word is just another URL to the generic
    // ranker; the retailer rule is what attaches the hint.
    expect(candidatePrior(candidate({ url: 'https://shop.example.com/backflat.jpg' }))).toBe(
      candidatePrior(candidate({ url: 'https://shop.example.com/cover.jpg' })),
    );
  });

  it('keeps the current cover in the shortlist and respects the limit', () => {
    const ranked = rankCoverCandidates(
      [
        candidate({ url: 'https://a.example.com/cover.jpg', position: 0 }),
        candidate({ url: 'https://b.example.com/cover.jpg', position: 3 }),
      ],
      'https://current.example.com/cover.jpg',
      2,
    );

    expect(ranked).toHaveLength(2);
    expect(ranked.map((entry) => entry.url)).toContain(
      'https://current.example.com/cover.jpg',
    );
  });
});
