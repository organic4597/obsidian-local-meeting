import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {
  DEFAULT_PRESET_ID,
  DEFAULT_AI_PRESETS,
  defaultAIPresets,
  localizeBuiltInPresets,
  normalizeAIPresets,
  resetBuiltInPreset,
  resetAllBuiltInPresets,
  renderPresetPreviewMarkdown,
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
import {
  summaryInput,
  standaloneSummaryInput,
  summarySchema,
  summarySchemaForPreset,
  buildSummaryInstructions,
  requestPresetRoute,
  requestSummary,
  validateSummary,
  summaryMarkdown,
  type MeetingSummary,
  type SummaryInput,
  type SummaryResult,
} from '../src/ai-summary';
import {contentLinks} from '../src/summary-content';
import type {Meeting} from '../src/model';
import {DEFAULT_AI_SKILLS} from '../src/ai-skills';
import {
  coerceLocalSummary,
  localModelCacheKey,
  requestLocalPresetRoute,
  requestLocalSummary,
} from '../src/local-llm';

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
    rules: 'C'.repeat(4500),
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
      guidance: 'G'.repeat(1200),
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
  assert.equal(normOneOnOne.sections[0]!.guidance.length, 1000);
  assert.equal(normOneOnOne.include.speakerSummaries, true);
  assert.equal(normOneOnOne.include.decisions, false); // Default for one-on-one preserved

  const normCustom = normalized.find(p => p.id === 'custom_abcd1234')!;
  assert.equal(normCustom.builtIn, false);
  assert.equal(normCustom.title.length, 60);
  assert.equal(normCustom.description.length, 400);
  assert.equal(normCustom.rules.length, 4000);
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
        overlappingSpeech: ['s1'],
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

const sseResponse = (payload: unknown) =>
  `data: ${JSON.stringify({type: 'response.output_text.delta', delta: JSON.stringify(payload)})}\n\ndata: ${JSON.stringify({type: 'response.completed', response: {status: 'completed'}})}\n\n`;

test('summaryInput omits presetProfile when undefined and updates sourceHash when provided', () => {
  const meeting: Meeting = {
    id: 'm1',
    note: 'meeting.md',
    directory: '/tmp/m1',
    started: '2026-12-09T09:00:00+09:00',
    speakers: {},
    segments: [{id: 's1', start: 0, end: 5000, text: '발언 1', speaker: 'spk1'}],
    rendered: {},
  };
  const presets = normalizeAIPresets(undefined);
  const legacy = summaryInput(meeting, '회의 본문', DEFAULT_AI_SKILLS);
  assert.equal('presetProfile' in legacy, false);

  const withAuto = summaryInput(meeting, '회의 본문', DEFAULT_AI_SKILLS, presetProfile(presets, 'auto'));
  const withInterview = summaryInput(meeting, '회의 본문', DEFAULT_AI_SKILLS, presetProfile(presets, 'interview'));
  assert.ok(withAuto.presetProfile);
  assert.notEqual(legacy.sourceHash, withAuto.sourceHash);
  assert.notEqual(withAuto.sourceHash, withInterview.sourceHash);
});

test('requestPresetRoute sends store: false and catalog-only payload without rules or sections', async () => {
  const presets = normalizeAIPresets(undefined);
  const catalog: PresetCatalogEntry[] = presets.map(p => ({
    id: p.id,
    title: p.title,
    description: p.description,
  }));
  const fallback = presets[0]!;
  const input = makeInput({document: '지원자의 백엔드 장애 대응 STAR 경험 면접 기록'});

  let capturedBody = '';
  const decision = await requestPresetRoute(
    input,
    catalog,
    fallback,
    'gpt-test',
    'bearer-token',
    async (url, method, _headers, body) => {
      assert.equal(url, 'https://api.openai.com/v1/responses');
      assert.equal(method, 'POST');
      capturedBody = body ?? '';
      return {
        status: 200,
        headers: {},
        text: sseResponse({presetId: 'interview', reason: '지원자 STAR 경험 질의응답입니다.'}),
      };
    },
  );

  const parsedBody = JSON.parse(capturedBody);
  assert.equal(parsedBody.store, false);
  assert.equal(parsedBody.stream, true);
  assert.equal(parsedBody.text.format.type, 'json_schema');
  assert.equal(parsedBody.text.format.strict, true);
  assert.deepEqual(parsedBody.text.format.schema, routingSchema(catalog));

  const userPayload = JSON.parse(parsedBody.input[0].content);
  assert.equal(userPayload.catalog.length, catalog.length);
  for (const item of userPayload.catalog) {
    assert.deepEqual(Object.keys(item).sort(), ['description', 'id', 'title']);
  }
  assert.equal('rules' in userPayload.catalog[0], false);
  assert.equal('sections' in userPayload.catalog[0], false);

  assert.deepEqual(decision, {
    presetId: 'interview',
    reason: '지원자 STAR 경험 질의응답입니다.',
    fallback: false,
  });

  // Malformed JSON inside completed SSE falls back safely to fallback preset
  const fallbackDecision = await requestPresetRoute(
    input,
    catalog,
    fallback,
    'gpt-test',
    'bearer-token',
    async () => ({
      status: 200,
      headers: {},
      text: `data: ${JSON.stringify({type: 'response.output_text.delta', delta: 'not-json'})}\n\ndata: ${JSON.stringify({type: 'response.completed', response: {status: 'completed'}})}\n\n`,
    }),
  );
  assert.equal(fallbackDecision.presetId, fallback.id);
  assert.equal(fallbackDecision.fallback, true);

  // Auth / HTTP error still propagates
  await assert.rejects(
    () =>
      requestPresetRoute(input, catalog, fallback, 'gpt-test', 'bad-token', async () => ({
        status: 401,
        headers: {},
        text: JSON.stringify({error: {message: 'unauthorized'}}),
      })),
  );
});

test('requestSummary with interview preset uses summarySchemaForPreset, enforces preset-over-skill priority, strips disabled blocks, and attaches preset meta', async () => {
  const presets = normalizeAIPresets(undefined);
  const interview = presets.find(p => p.id === 'interview')!;
  const input = makeInput({
    skills: undefined,
    document: '면접자가 트래픽 급증 장애를 캐시 계층 도입으로 해결했다고 설명했다.',
  });
  // Enable skills on input to verify preset-over-skill priority injection
  const skilledInput: SummaryInput = {
    ...input,
    skills: {
      version: 1,
      hash: '',
      enabled: ['summarize-meeting', 'stop-slop-ko', 'im-not-ai', 'k-humanizer'],
    },
  };
  // Re-create via summaryInput to get valid skill profile hash
  const meeting: Meeting = {
    id: 'm2',
    note: 'interview.md',
    directory: '/tmp/m2',
    started: '2026-12-09T09:00:00+09:00',
    speakers: {spk1: '면접관', spk2: '지원자'},
    segments: [
      {id: 's1', start: 0, end: 5000, text: '질문', speaker: 'spk1'},
      {id: 's2', start: 5000, end: 15000, text: '트래픽 장애를 해결했습니다', speaker: 'spk2'},
    ],
    rendered: {},
  };
  const realInput = summaryInput(
    meeting,
    skilledInput.document,
    DEFAULT_AI_SKILLS,
    presetProfile(presets, 'interview'),
  );

  // Verify summarySchema stays untouched
  assert.equal('sections' in (summarySchema.properties as Record<string, unknown>), false);

  const schema = summarySchemaForPreset(interview) as {
    required: string[];
    properties: {
      sections: {
        items: {
          required: string[];
          properties: {id: {enum: string[]}};
        };
      };
    };
  };
  assert.ok(schema.required.includes('sections'));
  assert.deepEqual(
    schema.properties.sections.items.properties.id.enum,
    interview.sections.map(s => s.id),
  );

  let sentReq: Record<string, unknown> | undefined;
  const selectionMeta = {
    id: interview.id,
    title: interview.title,
    mode: 'auto' as const,
    reason: '채용 면접 발화 구조입니다.',
    hash: presetContentHash(interview),
  };

  // Model returns disabled decisions/openQuestions/speakerSummaries despite instructions
  const modelPayload = {
    summary: '지원자 백엔드 역량 면접 요약입니다.',
    sections: [
      {
        id: 'interview-qna',
        title: '임의 제목',
        items: [{heading: '응답 지연 개선 경험은?', description: '캐시 도입으로 응답 지연 50% 개선', details: [], cells: [], evidence: ['s2']}],
      },
      {
        id: 'star-cases',
        title: '임의 STAR',
        items: [{heading: '대규모 트래픽 장애 대응', description: '트래픽 급증 장애 단독 대응', details: ['원인 분석 및 오토스케일링 조정'], cells: [], evidence: ['s2']}],
      },
    ],
    speakerSummaries: [{speakerId: 'spk2', points: [{description: '답변', evidence: ['s2']}]}],
    decisions: [{description: '합격 확정', evidence: ['s2']}],
    tasks: [{title: '2차 면접 일정 조율', assignee: '면접관', due: null, evidence: ['s1']}],
    events: [],
    openQuestions: [{description: '임의 확인사항', evidence: ['s1']}],
    terms: [],
  };

  const result = await requestSummary(
    realInput,
    'gpt-test',
    'bearer-token',
    async (_url, _method, _headers, body) => {
      sentReq = JSON.parse(body ?? '{}');
      return {status: 200, headers: {}, text: sseResponse(modelPayload)};
    },
    interview,
    selectionMeta,
  );

  // Also verify malformed data inside a disabled block (speakerSummaries) does not fail validation.
  const malformedDisabledPayload = {
    ...modelPayload,
    speakerSummaries: [{speakerId: 'pending', points: []}, {speakerId: 'ghost', points: [{description: 'bad', evidence: ['nonexistent']}]}],
  };
  const resilient = await requestSummary(
    realInput,
    'gpt-test',
    'bearer-token',
    async () => ({status: 200, headers: {}, text: sseResponse(malformedDisabledPayload)}),
    interview,
    selectionMeta,
  );
  assert.deepEqual(resilient.value.speakerSummaries, []);

  assert.equal(sentReq?.store, false);
  assert.equal(sentReq?.stream, true);
  const textCfg = sentReq?.text as {format: {schema: unknown}};
  assert.deepEqual(textCfg.format.schema, schema);

  const instructions = String(sentReq?.instructions ?? '');
  assert.match(instructions, /면접 · 인터뷰/);
  assert.match(instructions, /우선/);
  assert.match(instructions, /빈 배열/);
  assert.equal(instructions, buildSummaryInstructions(realInput, interview));

  // Disabled blocks stripped to [], terms kept as []
  assert.deepEqual(result.value.speakerSummaries, []);
  assert.deepEqual(result.value.decisions, []);
  assert.deepEqual(result.value.openQuestions, []);
  assert.deepEqual(result.value.terms, []);
  assert.equal(result.value.tasks.length, 1);
  // Sections aligned to preset order & titles
  assert.deepEqual(
    result.value.sections?.map(s => [s.id, s.title]),
    [
      ['star-cases', '핵심 경력 · 프로젝트 사례 (STAR 근거)'],
      ['interview-qna', '주요 질문과 답변'],
    ],
  );
  assert.deepEqual(result.preset, selectionMeta);

  // When preset.include.terms is false, terms is still kept as []
  const noTermsPreset: SummaryPreset = {
    ...interview,
    include: {...interview.include, terms: false},
  };
  const noTermsResult = await requestSummary(
    realInput,
    'gpt-test',
    'bearer-token',
    async () => ({
      status: 200,
      headers: {},
      text: sseResponse({
        ...modelPayload,
        terms: [{canonicalCandidate: 'Redis', observedForms: ['Redis'], category: 'technical', evidence: ['s2']}],
      }),
    }),
    noTermsPreset,
  );
  assert.deepEqual(noTermsResult.value.terms, []);
  assert.equal(noTermsResult.preset?.id, 'interview');
  assert.equal(noTermsResult.preset?.mode, 'manual');
});

test('summaryMarkdown renders preset template header, dynamic sections with audio links, omits empty blocks, and preserves legacy rendering', () => {
  const input = makeInput();
  const presetResult: SummaryResult = {
    sourceHash: input.sourceHash,
    model: 'gpt-test',
    created: '2026-12-09T09:30:00Z',
    preset: {
      id: 'interview',
      title: '면접 · 인터뷰',
      mode: 'auto',
      reason: '면접 대화',
      hash: 'preset-hash',
    },
    value: {
      summary: '핵심 요약 문장입니다.',
      sections: [
        {
          id: 'star-evidence',
          title: '핵심 경력 · 사례 (STAR 근거)',
          items: [{description: '대규모 장애를 복구함', evidence: ['s1']}],
        },
        {
          id: 'strengths',
          title: '확인된 강점 · 긍정 신호',
          items: [],
        },
      ],
      speakerSummaries: [],
      decisions: [],
      tasks: [],
      events: [],
      openQuestions: [],
      terms: [],
    },
  };

  const md = summaryMarkdown(presetResult, input, 'meeting.md');
  assert.match(md, /템플릿: 면접 · 인터뷰/);
  assert.match(md, /## 핵심 경력 · 사례 \(STAR 근거\)/);
  assert.match(md, /local-meeting:\/\/audio\?ranges=/);
  assert.doesNotMatch(md, /확인된 강점 · 긍정 신호/);
  assert.doesNotMatch(md, /## 인물별 발언 요약/);
  assert.doesNotMatch(md, /## 결정사항/);
  assert.doesNotMatch(md, /## 할 일/);
  assert.doesNotMatch(md, /## 일정 후보/);
  assert.doesNotMatch(md, /## 확인할 사항/);

  const withTasksMd = summaryMarkdown(
    {
      ...presetResult,
      value: {
        ...presetResult.value,
        tasks: [{title: '레퍼런스 체크 진행', assignee: '민수', due: '2026-12-12', evidence: ['s2']}],
      },
    },
    input,
    'meeting.md',
  );
  assert.match(withTasksMd, /## 할 일/);
  assert.match(
    withTasksMd,
    /\[레퍼런스 체크 진행 · 담당: 민수 · 기한: 2026-12-12\]\(local-meeting:\/\/audio\?ranges=/,
  );

  const legacyResult: SummaryResult = {
    sourceHash: input.sourceHash,
    model: 'gpt-test',
    created: '2026-12-09T09:30:00Z',
    value: {
      summary: '기존 요약입니다.',
      decisions: [],
      tasks: [],
      events: [],
      openQuestions: [],
      terms: [],
    },
  };
  const legacyMd = summaryMarkdown(legacyResult, input, 'meeting.md');
  assert.doesNotMatch(legacyMd, /템플릿:/);
  assert.match(legacyMd, /## 인물별 발언 요약/);
  assert.match(legacyMd, /## 결정사항[\s\S]*확정된 결정사항 없음/);
  assert.match(legacyMd, /## 할 일[\s\S]*확인된 할 일 없음/);
  assert.match(legacyMd, /## 일정 후보[\s\S]*확인된 일정 없음/);
  assert.match(legacyMd, /## 확인할 사항[\s\S]*추가 확인사항 없음/);
});

test('validateSummary rejects sections with invented evidence IDs or > 20 sections', () => {
  const validIds = new Set(['s1']);
  const base = {
    summary: '요약',
    decisions: [],
    tasks: [],
    events: [],
    openQuestions: [],
    terms: [],
  };

  assert.doesNotThrow(() =>
    validateSummary(
      {
        ...base,
        sections: [{id: 'sec-1', title: '섹션 1', items: [{description: '내용', evidence: ['s1']}]}],
      },
      validIds,
    ),
  );

  assert.throws(
    () =>
      validateSummary(
        {
          ...base,
          sections: [{id: 'sec-1', title: '섹션 1', items: [{description: '거짓', evidence: ['invented']}]}],
        },
        validIds,
      ),
    /원문은 변경하지 않았습니다/,
  );

  assert.throws(
    () =>
      validateSummary(
        {
          ...base,
          sections: Array.from({length: 21}, (_, i) => ({
            id: `sec-${i}`,
            title: `섹션 ${i}`,
            items: [],
          })),
        },
        validIds,
      ),
    /섹션|원문은 변경하지 않았습니다/,
  );
});

test('local LLM 2-stage preset routing handles response_format fallback, <think> fences, section coercion, include filtering, and audio-linked markdown', async () => {
  const presets = normalizeAIPresets(undefined);
  const catalog: PresetCatalogEntry[] = presets.map(p => ({
    id: p.id,
    title: p.title,
    description: p.description,
  }));
  const fallback = presets.find(p => p.id === 'team-meeting')!;
  const presentationPreset = presets.find(p => p.id === 'presentation-review')!;
  const input = makeInput({
    document: '신규 대시보드 데모 발표와 UI 개선 크리틱 및 Q&A를 진행했습니다.',
  });

  const requests: Array<Record<string, unknown>> = [];
  let stage1Attempts = 0;
  let seenAuth: string | undefined;

  const server = createServer((req, res) => {
    if (req.headers.authorization) seenAuth = req.headers.authorization;
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      let raw = '';
      req.setEncoding('utf8');
      req.on('data', chunk => {
        raw += chunk;
      });
      req.on('end', () => {
        const payload = JSON.parse(raw) as Record<string, unknown>;
        requests.push(payload);
        const messages = payload.messages as Array<{role: string; content: string}>;
        const sysPrompt = messages[0]?.content ?? '';
        const isStage1 = sysPrompt.includes('catalog');

        if (isStage1) {
          stage1Attempts++;
          if (stage1Attempts === 1 && payload.response_format) {
            res.writeHead(400, {'content-type': 'application/json'});
            res.end(JSON.stringify({error: {message: 'unsupported parameter: response_format'}}));
            return;
          }
          const content =
            '<think>발표와 리뷰 피드백, Q&A 중심이므로 presentation-review가 적합함</think>\n' +
            '```json\n' +
            JSON.stringify({
              presetId: 'presentation-review',
              reason: '발표 데모 공유와 리뷰 피드백 및 Q&A 중심 세션입니다.',
            }) +
            '\n```';
          res.writeHead(200, {'content-type': 'application/json'});
          res.end(JSON.stringify({choices: [{message: {role: 'assistant', content}}]}));
          return;
        }

        // Stage 2: return reordered, duplicate, and unknown sections + disabled speakerSummaries
        const stage2Content =
          '<think>섹션별 요약 생성</think>\n```json\n' +
          JSON.stringify({
            summary: '대시보드 데모 시연 후 개선 의견과 질의응답을 정리했습니다.',
            sections: [
              {
                id: 'review-qna',
                title: '임의 QA 제목',
                items: [{heading: '모바일 지원 일정은?', description: '모바일 지원 일정 질문과 Q3 답변', evidence: ['s2']}],
              },
              {
                id: 'unknown-section',
                title: '임의 추가 섹션',
                items: [{description: '무시되어야 할 항목', evidence: ['s1']}],
              },
              {
                id: 'presentation-core',
                title: '발표 내용 임의 제목',
                items: [{heading: '데모 시연', description: '신규 대시보드 시연 완료', evidence: ['s1']}],
              },
              {
                id: 'review-qna',
                title: 'qa',
                items: [{heading: '권한 설정은?', description: '권한 설정 질문 추가 확인 필요', evidence: ['bad-id']}],
              },
            ],
            speakerSummaries: [
              {speakerId: 'spk1', points: [{description: '비활성 블록 테스트', evidence: ['s1']}]},
            ],
            decisions: [{description: '차트 필터 UX를 다음 스프린트에서 개선', evidence: ['s2']}],
            tasks: [{title: '대시보드 피드백 반영', assignee: '민수', due: null, evidence: ['s1']}],
            events: [],
            openQuestions: [],
            terms: [],
          }) +
          '\n```';
        res.writeHead(200, {'content-type': 'application/json'});
        res.end(JSON.stringify({choices: [{message: {role: 'assistant', content: stage2Content}}]}));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const {port} = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/v1`;

  try {
    const decision = await requestLocalPresetRoute(
      input,
      catalog,
      fallback,
      baseUrl,
      'local:qwen2.5:7b',
    );
    assert.equal(stage1Attempts, 2);
    assert.equal(seenAuth, undefined);
    assert.deepEqual(decision, {
      presetId: 'presentation-review',
      reason: '발표 데모 공유와 리뷰 피드백 및 Q&A 중심 세션입니다.',
      fallback: false,
    });

    // Verify Stage 1 request body contains only catalog metadata (id, title, description)
    const stage1Messages = requests[0]!.messages as Array<{role: string; content: string}>;
    const stage1UserPayload = JSON.parse(stage1Messages[1]!.content) as {
      catalog: Array<Record<string, unknown>>;
      excerpt: string;
    };
    assert.equal(stage1UserPayload.catalog.length, catalog.length);
    for (const item of stage1UserPayload.catalog) {
      assert.deepEqual(Object.keys(item).sort(), ['description', 'id', 'title']);
      assert.equal('rules' in item, false);
      assert.equal('sections' in item, false);
    }

    const selectionMeta = {
      id: presentationPreset.id,
      title: presentationPreset.title,
      mode: 'auto' as const,
      reason: decision.reason,
      hash: presetContentHash(presentationPreset),
    };

    const result = await requestLocalSummary(
      input,
      baseUrl,
      'local:qwen2.5:7b',
      undefined,
      presentationPreset,
      selectionMeta,
    );

    // Stage 2 system prompt includes preset instructions and sections JSON guide
    const stage2Messages = requests[2]!.messages as Array<{role: string; content: string}>;
    assert.match(stage2Messages[0]!.content, /발표 · 리뷰 · 피드백/);
    assert.match(stage2Messages[0]!.content, /"sections":/);

    assert.equal(result.model, localModelCacheKey('qwen2.5:7b'));
    assert.deepEqual(result.preset, selectionMeta);
    assert.deepEqual(result.value.speakerSummaries, []);
    assert.equal(result.value.decisions.length, 1);
    assert.equal(result.value.tasks.length, 1);

    // Sections aligned to preset order & titles, duplicates merged, unknown dropped, bad evidence coerced to ['note']
    assert.deepEqual(
      result.value.sections?.map(s => [s.id, s.title]),
      [
        ['presentation-core', '발표 · 시연 핵심 요약'],
        ['review-qna', '질의응답 (Q&A)'],
      ],
    );
    assert.equal(result.value.sections?.[1]?.items.length, 2);
    assert.deepEqual(result.value.sections?.[1]?.items[1]?.evidence, ['note']);

    const md = summaryMarkdown(result, input, 'review.md');
    assert.match(md, /템플릿: 발표 · 리뷰 · 피드백/);
    assert.match(md, /> \[!abstract\] 발표 · 시연 핵심 요약/);
    assert.match(md, /## 질의응답 \(Q&amp;A\)/);
    assert.match(md, /- \*\*Q\.\*\* 모바일 지원 일정은\?/);
    assert.match(md, /local-meeting:\/\/audio\?ranges=/);

    // Direct coerceLocalSummary also strips disabled blocks for presets like interview
    const interviewPreset = presets.find(p => p.id === 'interview')!;
    const coercedInterview = coerceLocalSummary(
      {
        summary: '면접 요약',
        sections: [
          {id: 'star-cases', title: '임의', items: [{description: '장애 복구', evidence: ['s2']}]},
        ],
        decisions: [{description: '임의 결정', evidence: ['s1']}],
        openQuestions: [{description: '임의 질문', evidence: ['s1']}],
        speakerSummaries: [{speakerId: 'spk1', points: [{description: '질문', evidence: ['s1']}]}],
      },
      input,
      interviewPreset,
    );
    assert.deepEqual(coercedInterview.decisions, []);
    assert.deepEqual(coercedInterview.openQuestions, []);
    assert.deepEqual(coercedInterview.speakerSummaries, []);
    assert.equal(coercedInterview.sections?.[0]?.title, '핵심 경력 · 프로젝트 사례 (STAR 근거)');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('requestLocalPresetRoute gracefully falls back on hallucinated presetId or plain prose and propagates HTTP/URL errors', async () => {
  const presets = normalizeAIPresets(undefined);
  const catalog: PresetCatalogEntry[] = presets.map(p => ({
    id: p.id,
    title: p.title,
    description: p.description,
  }));
  const fallback = presets.find(p => p.id === 'team-meeting')!;
  const input = makeInput({document: '정기 주간 업무 회의 기록'});

  let mode: 'hallucinated' | 'prose' | 'http500' = 'hallucinated';
  const server = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      if (mode === 'http500') {
        res.writeHead(500, {'content-type': 'application/json'});
        res.end(JSON.stringify({error: {message: 'internal server error'}}));
        return;
      }
      const content =
        mode === 'hallucinated'
          ? JSON.stringify({presetId: 'hallucinated-id', reason: '임의 생성된 ID'})
          : '이 회의는 일반적인 팀 회의에 해당합니다.';
      res.writeHead(200, {'content-type': 'application/json'});
      res.end(JSON.stringify({choices: [{message: {role: 'assistant', content}}]}));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const {port} = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/v1`;

  try {
    mode = 'hallucinated';
    const hallucinatedDecision = await requestLocalPresetRoute(
      input,
      catalog,
      fallback,
      baseUrl,
      'qwen2.5:7b',
    );
    assert.equal(hallucinatedDecision.presetId, 'team-meeting');
    assert.equal(hallucinatedDecision.fallback, true);
    assert.ok(hallucinatedDecision.reason.length > 0);

    mode = 'prose';
    const proseDecision = await requestLocalPresetRoute(
      input,
      catalog,
      fallback,
      baseUrl,
      'qwen2.5:7b',
    );
    assert.equal(proseDecision.presetId, 'team-meeting');
    assert.equal(proseDecision.fallback, true);
    assert.ok(proseDecision.reason.length > 0);

    mode = 'http500';
    await assert.rejects(() =>
      requestLocalPresetRoute(input, catalog, fallback, baseUrl, 'qwen2.5:7b'),
    );

    await assert.rejects(
      () =>
        requestLocalPresetRoute(
          input,
          catalog,
          fallback,
          'https://api.openai.com/v1',
          'qwen2.5:7b',
        ),
      /localhost/,
    );
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('rich section formats (callout, bullets with details, table with pipe escaping, qa, numbered) all preserve clickable audio links', () => {
  const richMeeting: Meeting = {
    id: 'm-rich',
    note: 'review.md',
    directory: '/tmp/m-rich',
    started: '2026-12-09T00:00:00Z',
    speakers: {spk1: '민수', spk2: '지영'},
    segments: [
      {id: 's1', start: 0, end: 5000, text: '대시보드 v2 필터와 내보내기 시연입니다.', speaker: 'spk1'},
      {id: 's2', start: 6000, end: 12000, text: '필터 초기화 버튼을 상단 우측에 고정하면 좋겠습니다.', speaker: 'spk2'},
    ],
    rendered: {},
  };
  const input = summaryInput(richMeeting, '신규 배포 리뷰 및 Q&A와 타임라인 논의');
  const reviewPreset = DEFAULT_AI_PRESETS.find(p => p.id === 'presentation-review')!;
  const result: SummaryResult = {
    sourceHash: input.sourceHash,
    model: 'gpt-test',
    created: '2026-12-09T00:00:00Z',
    preset: {
      id: reviewPreset.id,
      title: reviewPreset.title,
      mode: 'manual',
      hash: presetContentHash(reviewPreset),
    },
    value: {
      summary: '배포 전 최종 디자인·기술 리뷰 요약입니다.',
      sections: [
        {
          id: 'presentation-core',
          title: '발표 · 시연 핵심 요약',
          format: 'callout',
          calloutType: 'abstract',
          items: [
            {
              heading: '시연 범위',
              description: '대시보드 v2 필터와 내보내기 기능 시연',
              details: ['응답 속도 200ms 이하 달성'],
              evidence: ['s1'],
            },
          ],
        },
        {
          id: 'strengths-plus',
          title: '잘된 점 · 유지할 강점 (+)',
          format: 'bullets',
          items: [
            {
              heading: '키보드 탐색',
              description: '단축키 흐름이 직관적이라는 평가',
              details: ['Tab 이동 순서 일관성 확보'],
              evidence: ['s2'],
            },
          ],
        },
        {
          id: 'improvements-delta',
          title: '개선 제안 · 보완 피드백 (Δ)',
          format: 'table',
          columns: ['영역 · 대상', '지적된 문제 · 피드백', '제안된 개선안 · 비고'],
          items: [
            {
              description: '필터 초기화 버튼 위치 개선',
              cells: ['UX | 필터 바', '초기화 버튼이 스크롤 아래에 숨음', '상단 우측 고정 배치'],
              evidence: ['s2'],
            },
          ],
        },
        {
          id: 'review-qna',
          title: '질의응답 (Q&A)',
          format: 'qa',
          items: [
            {
              heading: '모바일 뷰포트 지원 시점은?',
              description: '데스크톱 안정화 후 Q3에 별도 착수',
              details: ['우선 1280px 이상 기준 검증'],
              evidence: ['s1'],
            },
          ],
        },
        {
          id: 'revision-priority',
          title: '수정 · 반영 우선순위',
          format: 'numbered',
          items: [
            {
              heading: '1순위 필터 바 고정',
              description: '출시 전 이번 주 내 반영',
              details: ['민수 담당'],
              evidence: ['s2'],
            },
          ],
        },
      ],
      decisions: [],
      tasks: [],
      events: [],
      openQuestions: [],
      terms: [],
      speakerSummaries: [],
    },
  };

  const md = summaryMarkdown(result, input, 'review.md');
  assert.match(md, /> \[!abstract\] 요약/);
  assert.match(md, /> \[!abstract\] 발표 · 시연 핵심 요약/);
  assert.match(md, /- \*\*키보드 탐색\*\*: /);
  assert.match(md, /  - Tab 이동 순서 일관성 확보/);
  assert.match(md, /\| 영역 · 대상 \| 지적된 문제 · 피드백 \| 제안된 개선안 · 비고 \|/);
  assert.match(md, /UX \\\| 필터 바/);
  assert.match(md, /- \*\*Q\.\*\* 모바일 뷰포트 지원 시점은\?/);
  assert.match(md, /1\. \*\*1순위 필터 바 고정\*\* — /);

  // Every one of the 5 formats produced a clickable audio playback link
  const links = contentLinks(md);
  assert.equal(links.length, 5);
  assert.ok(links.every(l => l.ranges.length > 0));

  // Live preview generator covers all formats and enabled structured blocks
  const preview = renderPresetPreviewMarkdown(reviewPreset);
  assert.match(preview, /> \[!abstract\] 발표 · 시연 핵심 요약/);
  assert.match(preview, /\| 영역 · 대상 \| 지적된 문제 · 피드백 \| 제안된 개선안 · 비고 \|/);
  assert.match(preview, /- \*\*Q\.\*\*/);
  assert.match(preview, /1\. \*\*1단계/);
});

test('normalizeAIPresets auto-upgrades unmodified v1 built-ins to rich v2 templates while preserving custom edits', () => {
  const v1Untouched = {
    id: 'team-meeting',
    title: '팀 · 단체 회의',
    description: '이전 v1 설명',
    rules: '단순 경과 나열 대신 핵심 쟁점, 진행 장애요인(Blocker), 합의된 결정, 담당자·기한 중심의 후속 조치를 명확히 구분한다. 제안·검토와 확정 결정을 섞지 않으며, 다루지 않은 섹션은 빈 배열로 둔다.',
    sections: [{id: 'agenda-discussion', title: '안건별 주요 논의', guidance: '짧은 가이드'}],
    include: {speakerSummaries: false, decisions: true, tasks: true, events: true, openQuestions: true, terms: true},
    builtIn: true,
    enabledForAuto: false,
  };
  const customPreset: SummaryPreset = {
    id: 'custom_keep123',
    title: '내 커스텀 템플릿',
    description: '사용자 전용',
    rules: '내 규칙',
    sections: [{id: 'sec-1', title: '내 섹션', format: 'table', columns: ['A', 'B'], guidance: '표로 정리'}],
    include: {speakerSummaries: false, decisions: false, tasks: true, events: false, openQuestions: false, terms: true},
    builtIn: false,
    enabledForAuto: true,
  };

  const upgraded = normalizeAIPresets([v1Untouched, customPreset]);
  const team = upgraded.find(p => p.id === 'team-meeting')!;
  assert.equal(team.sections.length, 4);
  assert.equal(team.sections[0]!.format, 'callout');
  assert.equal(team.sections[2]!.format, 'table');
  assert.equal(team.enabledForAuto, false); // User's enabledForAuto toggle preserved

  const keptCustom = upgraded.find(p => p.id === 'custom_keep123')!;
  assert.equal(keptCustom.sections[0]!.format, 'table');
  assert.deepEqual(keptCustom.sections[0]!.columns, ['A', 'B']);

  // Untouched v2 built-in also upgrades to latest Clarity v3 while preserving enabledForAuto
  const v2Untouched = {
    id: 'one-on-one',
    title: '1:1 미팅 · 면담',
    description: '이전 v2 설명',
    rules: [
      '1. 일방적 업무 보고서가 아니라 구성원의 고민·컨디션·병목·커리어 성장과 양방향 피드백 맥락을 존중해 객관적으로 기록한다.',
      '2. 감정적 과장이나 임의 평가를 금지하고, 발언에 나온 구체적 상황·어려움·요청 사항을 `heading`과 하위 `details`로 명확히 남긴다.',
      '3. 구체적 담당자·기한이 정해진 실행 항목은 `tasks`로, 다음 면담/체크인 일정은 `events`로 분리해 섹션과 중복되지 않게 한다.',
      '4. 다루지 않은 영역(예: 커리어 논의가 없었던 경우)은 억지로 채우지 말고 `items: []`로 비운다.',
    ].join('\n'),
    sections: DEFAULT_AI_PRESETS.find(p => p.id === 'one-on-one')!.sections.map(s => ({...s, guidance: 'old v2 guidance'})),
    include: {speakerSummaries: false, decisions: false, tasks: true, events: true, openQuestions: true, terms: true},
    builtIn: true,
    enabledForAuto: false,
  };
  const upgradedV2 = normalizeAIPresets([v2Untouched]);
  const oneOnOne = upgradedV2.find(p => p.id === 'one-on-one')!;
  assert.equal(oneOnOne.rules, DEFAULT_AI_PRESETS.find(p => p.id === 'one-on-one')!.rules);
  assert.equal(oneOnOne.enabledForAuto, false);

  // resetAllBuiltInPresets restores all 10 built-ins while preserving user custom presets
  const afterResetAll = resetAllBuiltInPresets(upgraded);
  assert.equal(afterResetAll.length, 11);
  assert.equal(afterResetAll.find(p => p.id === 'team-meeting')?.enabledForAuto, true);
  assert.equal(afterResetAll.find(p => p.id === 'custom_keep123')?.title, '내 커스텀 템플릿');
});

test('standaloneSummaryInput summarizes an open markdown document without recording sources', async () => {
  const generalPreset = DEFAULT_AI_PRESETS.find(p => p.id === 'general-note')!;
  const input = standaloneSummaryInput(
    '# 프로젝트 메모\n내일까지 배포 체크리스트를 정리하기로 했다.',
    '2026-12-10T01:00:00.000Z',
    DEFAULT_AI_SKILLS,
    presetProfile([...DEFAULT_AI_PRESETS], 'general-note'),
  );
  assert.deepEqual(input.sources, []);
  assert.ok(input.sourceHash.length === 64);

  const mockSummary = {
    sections: [
      {
        id: 'highlights',
        title: '핵심 요점',
        items: [{heading: '배포 준비', description: '내일까지 배포 체크리스트를 정리한다.', details: [], cells: [], evidence: ['note']}],
      },
    ],
    speakerSummaries: [],
    summary: '배포 체크리스트 정리 메모',
    decisions: [],
    tasks: [{title: '배포 체크리스트 정리', assignee: null, due: '2026-12-11', evidence: ['note']}],
    events: [],
    openQuestions: [],
    terms: [],
  };
  const sse = `data: ${JSON.stringify({type: 'response.output_text.delta', delta: JSON.stringify(mockSummary)})}\n\ndata: ${JSON.stringify({type: 'response.completed', response: {status: 'completed'}})}\n\n`;
  const result = await requestSummary(
    input,
    'gpt-test',
    'token',
    async () => ({status: 200, headers: {}, text: sse}),
    generalPreset,
  );
  const md = summaryMarkdown(result, input, '01-메모/프로젝트 메모.md', false);
  assert.match(md, /\[\[01-메모\/프로젝트 메모\|원문 보기\]\]/);
  assert.match(md, /> \[!abstract\] 핵심 요점/);
  assert.match(md, /배포 체크리스트 정리/);
});

test('English built-in presets are complete, localized, and preserve user customizations',()=>{
  const ko=defaultAIPresets('ko'),en=defaultAIPresets('en');
  assert.equal(en.length,ko.length);
  assert.deepEqual(en.map(p=>p.id),ko.map(p=>p.id));
  assert.ok(en.every(p=>p.builtIn));
  assert.doesNotMatch(JSON.stringify(en),/[가-힣]/);
  const untouched={...structuredClone(ko[0]!),enabledForAuto:false};
  const edited={...structuredClone(ko[1]!),title:'My edited template'};
  const custom={...structuredClone(ko[2]!),id:'custom_test',builtIn:false,title:'사용자 템플릿'};
  const localized=localizeBuiltInPresets([untouched,edited,custom],'en');
  assert.equal(localized[0]!.id,untouched.id);
  assert.equal(localized[0]!.enabledForAuto,false);
  assert.doesNotMatch(JSON.stringify(localized[0]),/[가-힣]/);
  assert.equal(localized[1]!.title,'My edited template');
  assert.equal(localized[2]!.title,'사용자 템플릿');
  assert.equal(localized[2]!.builtIn,false);
});

test('English routing instructions and fallback reasons stay English',()=>{
  assert.match(routingInstructions('en'),/English/);
  assert.doesNotMatch(routingInstructions('en'),/[가-힣]/);
  const fallback=defaultAIPresets('en')[0]!;
  const decision=parseRouteDecision({presetId:'missing',reason:'무시'},[{id:'team-meeting',title:'Team',description:'Team'}],fallback,'en');
  assert.equal(decision.fallback,true);
  assert.doesNotMatch(decision.reason,/[가-힣]/);
});
