import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PRESET_ID,
  DEFAULT_AI_PRESETS,
  normalizeAIPresets,
  resetBuiltInPreset,
  resolveEffectivePreset,
  presetContentHash,
  presetProfile,
  buildRoutingExcerpt,
  routingInstructions,
  routingSchema,
  parseRouteDecision,
  normalizeSummarySections,
  applyPresetIncludeFilters,
  type SummaryPreset,
  type PresetCatalogEntry,
} from '../src/ai-presets';
import type {MeetingSummary, SummaryInput} from '../src/ai-summary';

function makeInput(overrides: Partial<SummaryInput> = {}): SummaryInput {
  return {
    sourceHash: 'hash',
    started: '2026-12-09T09:00:00+09:00',
    document: '기본 회의 내용',
    sources: [
      {id: 's1', start: 0, end: 5000, speaker: '민수', speakerId: 'spk1', text: '발언 1'},
      {id: 's2', start: 5000, end: 10000, speaker: '영희', speakerId: 'spk2', text: '발언 2'},
    ],
    ...overrides,
  };
}

test('DEFAULT_AI_PRESETS defines 10 valid built-in presets with team-meeting and speakerSummaries off', () => {
  assert.equal(DEFAULT_PRESET_ID, 'team-meeting');
  assert.equal(DEFAULT_AI_PRESETS.length, 10);

  const ids = new Set(DEFAULT_AI_PRESETS.map(p => p.id));
  assert.equal(ids.size, 10);
  assert.ok(ids.has('team-meeting'));

  for (const preset of DEFAULT_AI_PRESETS) {
    assert.equal(preset.builtIn, true);
    assert.equal(preset.enabledForAuto, true);
    assert.equal(preset.include.speakerSummaries, false);
    assert.ok(preset.title.trim().length >= 1 && preset.title.length <= 60);
    assert.ok(preset.description.trim().length >= 1 && preset.description.length <= 400);
    assert.ok(preset.rules.length <= 2000);
    assert.ok(preset.sections.length >= 1 && preset.sections.length <= 12);

    const sectionIds = new Set(preset.sections.map(s => s.id));
    assert.equal(sectionIds.size, preset.sections.length);
    for (const section of preset.sections) {
      assert.ok(section.id.trim().length >= 1);
      assert.ok(section.title.trim().length >= 1 && section.title.length <= 80);
      assert.ok(section.guidance.length <= 500);
    }
  }
});

test('normalizeAIPresets preserves edits and custom presets, merges missing built-ins, clamps fields, and falls back on corruption', () => {
  assert.deepEqual(normalizeAIPresets(undefined), DEFAULT_AI_PRESETS);
  assert.deepEqual(normalizeAIPresets(null), DEFAULT_AI_PRESETS);
  assert.deepEqual(normalizeAIPresets('corrupted'), DEFAULT_AI_PRESETS);
  assert.deepEqual(normalizeAIPresets([]), DEFAULT_AI_PRESETS);
  assert.deepEqual(normalizeAIPresets([42, null, {id: ''}]), DEFAULT_AI_PRESETS);

  const custom: SummaryPreset = {
    id: 'custom_abcd1234',
    title: 'A'.repeat(100),
    description: 'B'.repeat(500),
    rules: 'C'.repeat(2500),
    sections: [],
    include: {
      speakerSummaries: true,
      decisions: false,
      tasks: true,
      events: false,
      openQuestions: false,
      terms: false,
    },
    builtIn: true, // Should be forced false for non-built-in IDs
    enabledForAuto: false,
  };

  const editedBuiltIn = {
    id: 'one-on-one',
    title: '커스텀 1:1',
    description: '수정된 설명',
    rules: '수정된 규칙',
    sections: Array.from({length: 15}, (_, i) => ({
      id: `s-${i}`,
      title: `섹션 ${i}`,
      guidance: 'G'.repeat(600),
    })),
    include: {speakerSummaries: true},
    builtIn: false, // Should be forced true for built-in IDs
    enabledForAuto: false,
  };

  const normalized = normalizeAIPresets([editedBuiltIn, custom]);
  assert.equal(normalized.length, 11); // 10 built-ins + 1 custom

  const normOneOnOne = normalized.find(p => p.id === 'one-on-one')!;
  assert.equal(normOneOnOne.builtIn, true);
  assert.equal(normOneOnOne.title, '커스텀 1:1');
  assert.equal(normOneOnOne.enabledForAuto, false);
  assert.equal(normOneOnOne.sections.length, 12);
  assert.equal(normOneOnOne.sections[0]!.guidance.length, 500);
  assert.equal(normOneOnOne.include.speakerSummaries, true);
  assert.equal(normOneOnOne.include.decisions, false); // Default for one-on-one preserved

  const normCustom = normalized.find(p => p.id === 'custom_abcd1234')!;
  assert.equal(normCustom.builtIn, false);
  assert.equal(normCustom.title.length, 60);
  assert.equal(normCustom.description.length, 400);
  assert.equal(normCustom.rules.length, 2000);
  assert.equal(normCustom.sections.length, 1); // Empty sections clamped/populated to 1
  assert.equal(normCustom.enabledForAuto, false);

  // resetBuiltInPreset restores only the target built-in without mutating input
  const beforeReset = structuredClone(normalized);
  const afterReset = resetBuiltInPreset(normalized, 'one-on-one');
  assert.deepEqual(normalized, beforeReset);
  const restored = afterReset.find(p => p.id === 'one-on-one')!;
  assert.deepEqual(restored, DEFAULT_AI_PRESETS.find(p => p.id === 'one-on-one'));
  assert.equal(afterReset.find(p => p.id === 'custom_abcd1234')?.title.length, 60);
});

test('resolveEffectivePreset handles manual, deleted manual, auto >= 2, auto == 1, and auto == 0', () => {
  const presets = normalizeAIPresets(undefined);

  // Valid manual ID
  const manual = resolveEffectivePreset(presets, 'retrospective');
  assert.equal(manual.mode, 'manual');
  assert.equal(manual.preset?.id, 'retrospective');
  assert.equal(manual.fallback.id, 'retrospective');

  // Deleted manual ID -> falls back to auto
  const deletedManual = resolveEffectivePreset(presets, 'nonexistent-preset');
  assert.equal(deletedManual.mode, 'auto');
  assert.equal(deletedManual.preset, undefined);
  assert.equal(deletedManual.catalog.length, 10);
  assert.equal(deletedManual.fallback.id, 'team-meeting');

  // Auto with 2+ enabled (with team-meeting disabled -> fallback should be first enabled)
  const twoEnabled = presets.map(p => ({
    ...p,
    enabledForAuto: p.id === 'interview' || p.id === 'study-session',
  }));
  const autoTwo = resolveEffectivePreset(twoEnabled, 'auto');
  assert.equal(autoTwo.mode, 'auto');
  assert.equal(autoTwo.preset, undefined);
  assert.deepEqual(autoTwo.catalog.map(c => c.id), ['interview', 'study-session']);
  assert.equal(autoTwo.fallback.id, 'interview');

  // Auto with 1 enabled -> direct preset
  const oneEnabled = presets.map(p => ({
    ...p,
    enabledForAuto: p.id === 'client-meeting',
  }));
  const autoOne = resolveEffectivePreset(oneEnabled, 'auto');
  assert.equal(autoOne.mode, 'auto');
  assert.equal(autoOne.preset?.id, 'client-meeting');
  assert.equal(autoOne.fallback.id, 'client-meeting');

  // Auto with 0 enabled -> fallback to team-meeting
  const zeroEnabled = presets.map(p => ({...p, enabledForAuto: false}));
  const autoZero = resolveEffectivePreset(zeroEnabled, 'auto');
  assert.equal(autoZero.mode, 'auto');
  assert.equal(autoZero.preset?.id, 'team-meeting');
  assert.equal(autoZero.fallback.id, 'team-meeting');
});

test('presetContentHash and presetProfile reflect content and mode changes deterministically', () => {
  const presets = normalizeAIPresets(undefined);
  const p1 = presetProfile(presets, 'auto');
  const p2 = presetProfile(presets, 'team-meeting');
  assert.equal(p1.mode, 'auto');
  assert.equal(p2.mode, 'manual');
  assert.notDeepEqual(p1, p2);

  const edited = presets.map(p =>
    p.id === 'team-meeting' ? {...p, rules: p.rules + ' 추가 규칙'} : p,
  );
  assert.notEqual(
    presetContentHash(presets[0]!),
    presetContentHash(edited[0]!),
  );
  assert.notDeepEqual(presetProfile(presets, 'team-meeting'), presetProfile(edited, 'team-meeting'));
  assert.notDeepEqual(presetProfile(presets, 'auto'), presetProfile(edited, 'auto'));
});

test('buildRoutingExcerpt keeps output <= 6500 chars on 50000-char document while preserving head, middle, tail, and timedNotes', () => {
  const headMarker = 'HEAD_SIGNAL_MARKER';
  const midMarker = 'MIDDLE_SIGNAL_MARKER';
  const tailMarker = 'TAIL_SIGNAL_MARKER';
  const noteMarker = 'USER_TIMED_NOTE_MARKER';

  const pad = '가나다라마바사아자차 ';
  const chunk = pad.repeat(3000); // > 30000 chars
  const longDoc = `${headMarker} ${chunk.slice(0, 26000)} ${midMarker} ${chunk.slice(0, 26000)} ${tailMarker}`;
  assert.ok(longDoc.length >= 50000);

  const input = makeInput({
    document: longDoc,
    timedNotes: [
      {
        id: 'n1',
        from: 0,
        to: 20,
        start: 1000,
        end: 1000,
        updated: '2026-12-09T09:00:00Z',
        source: 'capture-clock',
        uncertaintyMs: 300,
        text: `${noteMarker} ${'필기내용 '.repeat(500)}`,
        nearbySpeech: ['s1'],
      },
    ],
  });

  const excerpt = buildRoutingExcerpt(input);
  assert.ok(excerpt.length <= 6500, `Expected <= 6500 chars, got ${excerpt.length}`);
  assert.ok(excerpt.includes(headMarker));
  assert.ok(excerpt.includes(midMarker));
  assert.ok(excerpt.includes(tailMarker));
  assert.ok(excerpt.includes(noteMarker));
  assert.ok(excerpt.includes('2')); // speaker / source counts in meta summary

  const shortDoc = '짧은 회의 전사 전체 내용입니다.';
  const shortExcerpt = buildRoutingExcerpt(makeInput({document: shortDoc}));
  assert.ok(shortExcerpt.includes(shortDoc));
  assert.ok(!shortExcerpt.includes('[본문 앞부분]'));
});

test('routingInstructions, routingSchema, and parseRouteDecision handle valid and invalid route responses', () => {
  const presets = normalizeAIPresets(undefined);
  const catalog: PresetCatalogEntry[] = presets.map(p => ({
    id: p.id,
    title: p.title,
    description: p.description,
  }));
  const fallback = presets[0]!;

  const instructions = routingInstructions();
  assert.ok(instructions.includes('presetId'));
  assert.ok(instructions.includes('reason'));

  const schema = routingSchema(catalog) as {
    required: string[];
    properties: {presetId: {enum: string[]}};
  };
  assert.deepEqual(schema.required, ['presetId', 'reason']);
  assert.equal(schema.properties.presetId.enum.length, 10);

  const valid = parseRouteDecision(
    {presetId: 'interview', reason: '지원자 STAR 경험 질의응답 중심입니다.'},
    catalog,
    fallback,
  );
  assert.deepEqual(valid, {
    presetId: 'interview',
    reason: '지원자 STAR 경험 질의응답 중심입니다.',
    fallback: false,
  });

  const unknownId = parseRouteDecision(
    {presetId: 'hallucinated-id', reason: '임의 생성'},
    catalog,
    fallback,
  );
  assert.deepEqual(unknownId, {
    presetId: fallback.id,
    reason: '자동 판별 결과를 확인하지 못해 기본 템플릿을 적용했습니다.',
    fallback: true,
  });

  const malformed = parseRouteDecision('not-an-object', catalog, fallback);
  assert.deepEqual(malformed, {
    presetId: fallback.id,
    reason: '자동 판별 결과를 확인하지 못해 기본 템플릿을 적용했습니다.',
    fallback: true,
  });
});

test('normalizeSummarySections aligns order & titles, merges duplicate IDs, drops unknown IDs, and matches by title fallback', () => {
  const preset = DEFAULT_AI_PRESETS.find(p => p.id === 'retrospective')!;
  const validIds = new Set(['s1', 's2']);

  const raw = [
    // Out of order + mismatched title
    {
      id: 'try',
      title: '잘못된 제목',
      items: [{description: '재발 방지 가드레일 추가', evidence: ['s1']}],
    },
    // Unknown ID and unknown title -> should be dropped
    {
      id: 'invented-section',
      title: '없는 섹션',
      items: [{description: '무시되어야 함', evidence: ['s1']}],
    },
    // Mismatched ID but exact title match -> matches 'keep'
    {
      id: 'wrong-id',
      title: '잘된 점 (Keep)',
      items: [{description: '빠른 롤백 대응', evidence: ['s2']}],
    },
    // Duplicate ID 'try' -> merged in order
    {
      id: 'try',
      title: 'try',
      items: [{description: '모니터링 알람 기준 보완', evidence: ['bad-id']}],
    },
  ];

  // With coerceEvidence=false (OpenAI mode), invalid evidence is preserved for validateSummary to catch
  const strictSections = normalizeSummarySections(raw, preset, validIds, false);
  assert.equal(strictSections.length, 2);
  assert.equal(strictSections[0]!.id, 'keep');
  assert.equal(strictSections[0]!.title, '잘된 점 (Keep)');
  assert.equal(strictSections[0]!.items.length, 1);
  assert.equal(strictSections[1]!.id, 'try');
  assert.equal(strictSections[1]!.title, '개선 방향 · 재발 방지 원칙 (Try)');
  assert.equal(strictSections[1]!.items.length, 2);
  assert.deepEqual(strictSections[1]!.items[1]!.evidence, ['bad-id']);

  // With coerceEvidence=true (Local LLM mode), invalid evidence falls back to ['note']
  const coercedSections = normalizeSummarySections(raw, preset, validIds, true);
  assert.deepEqual(coercedSections[1]!.items[1]!.evidence, ['note']);

  assert.deepEqual(normalizeSummarySections(undefined, preset, validIds, true), []);
});

test('applyPresetIncludeFilters zeroes disabled blocks and keeps terms: [] when include.terms is false', () => {
  const lecturePreset = DEFAULT_AI_PRESETS.find(p => p.id === 'lecture-seminar')!;
  // lecture-seminar has: tasks=true, terms=true; speakerSummaries/decisions/events/openQuestions=false
  const summary: MeetingSummary = {
    speakerSummaries: [{speakerId: 'spk1', points: [{description: '발언', evidence: ['s1']}]}],
    summary: '강연 요약',
    decisions: [{description: '임의 결정', evidence: ['s1']}],
    tasks: [{title: '후속 학습', assignee: null, due: null, evidence: ['s1']}],
    events: [{title: '임의 일정', start: null, end: null, whenText: '내일', evidence: ['s1']}],
    openQuestions: [{description: '임의 질문', evidence: ['s1']}],
    terms: [{canonicalCandidate: 'LLM', observedForms: ['LLM'], category: 'technical', evidence: ['s1']}],
  };

  const filteredLecture = applyPresetIncludeFilters(summary, lecturePreset);
  assert.deepEqual(filteredLecture.speakerSummaries, []);
  assert.deepEqual(filteredLecture.decisions, []);
  assert.equal(filteredLecture.tasks.length, 1);
  assert.deepEqual(filteredLecture.events, []);
  assert.deepEqual(filteredLecture.openQuestions, []);
  assert.equal(filteredLecture.terms?.length, 1);

  const noTermsPreset: SummaryPreset = {
    ...lecturePreset,
    include: {...lecturePreset.include, terms: false, tasks: false},
  };
  const filteredNoTerms = applyPresetIncludeFilters(summary, noTermsPreset);
  assert.deepEqual(filteredNoTerms.tasks, []);
  assert.deepEqual(filteredNoTerms.terms, []);
  assert.ok(Array.isArray(filteredNoTerms.terms));
});
