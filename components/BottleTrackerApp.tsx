'use client';

/**
 * BottleTrackerApp.tsx
 *
 * PWA zur täglichen Erfassung der Flaschenaufbereitung bei der
 * Gasflaschenklinik (Kunde von StaffEssenz GmbH).
 *
 * Diese Version ist an eine echte Supabase-Datenbank angebunden:
 * Alle Zahlen, Unterschriften und Korrekturen werden dauerhaft
 * gespeichert und sind auf jedem Gerät sofort sichtbar.
 *
 * Voraussetzung: lib/supabaseClient.ts ist eingerichtet und die
 * Umgebungsvariablen NEXT_PUBLIC_SUPABASE_URL / _ANON_KEY sind gesetzt.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import SignaturePad from 'signature_pad';
import { supabase } from '@/lib/supabaseClient';
import {
  Home,
  CalendarDays,
  BarChart3,
  PenLine,
  Trash2,
  ArrowRight,
  Check,
  Download,
  X,
} from 'lucide-react';

// ---------------------------------------------------------------------------
// 1. Typen & Konstanten
// ---------------------------------------------------------------------------

type Tab = 'heute' | 'woche' | 'monat';
type EntryStep = 'entry' | 'sign1' | 'sign2' | 'done';

interface Correction {
  id?: string;
  prevFive: number;
  prevEleven: number;
  prevReject: number;
  newFive: number;
  newEleven: number;
  newReject: number;
  note: string;
  sig1Name: string;
  sig1At: string;
  sig2Name: string;
  sig2At: string;
}

interface BottleEntry {
  id?: string;
  entryDate: string; // 'YYYY-MM-DD'
  fiveKgCount: number;
  elevenKgCount: number;
  rejectCount: number;
  sig1Name: string | null;
  signedGasflaschenklinikAt: string | null;
  signatureGasflaschenklinikUrl: string | null;
  sig2Name: string | null;
  signedStaffEssenzAt: string | null;
  signatureStaffEssenzUrl: string | null;
  corrections: Correction[];
}

const DAY_NAMES = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const WEEKEND_INDICES = [5, 6];
const MONTH_NAMES = [
  'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
];

function todayKey(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function addDaysToKey(key: string, days: number): string {
  const d = new Date(`${key}T00:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function getMondayKeyForOffset(weekOffset: number): string {
  const base = new Date();
  const day = base.getDay();
  const mondayOffset = day === 0 ? -6 : 1 - day;
  return todayKey(mondayOffset + weekOffset * 7);
}

function getISOWeekNumber(dateKey: string): number {
  const date = new Date(`${dateKey}T00:00:00`);
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

function formatDateLabel(key: string): string {
  const d = new Date(`${key}T00:00:00`);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.${d.getFullYear()}`;
}

function emptyEntry(dateKey: string): BottleEntry {
  return {
    entryDate: dateKey,
    fiveKgCount: 0,
    elevenKgCount: 0,
    rejectCount: 0,
    sig1Name: null,
    signedGasflaschenklinikAt: null,
    signatureGasflaschenklinikUrl: null,
    sig2Name: null,
    signedStaffEssenzAt: null,
    signatureStaffEssenzUrl: null,
    corrections: [],
  };
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(',');
  const mime = header.match(/:(.*?);/)?.[1] ?? 'image/png';
  const binary = atob(base64);
  const array = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) array[i] = binary.charCodeAt(i);
  return new Blob([array], { type: mime });
}

async function uploadSignature(dataUrl: string, path: string): Promise<string> {
  const blob = dataUrlToBlob(dataUrl);
  const { error } = await supabase.storage.from('signatures').upload(path, blob, {
    upsert: true,
    contentType: 'image/png',
  });
  if (error) throw error;
  const { data } = supabase.storage.from('signatures').getPublicUrl(path);
  return data.publicUrl;
}

// ---------------------------------------------------------------------------
// 2. Datenbank <-> App: Laden und Speichern
// ---------------------------------------------------------------------------

function rowToEntry(row: any): BottleEntry {
  return {
    id: row.id,
    entryDate: row.entry_date,
    fiveKgCount: row.five_kg_count,
    elevenKgCount: row.eleven_kg_count,
    rejectCount: row.reject_count,
    sig1Name: row.sig1_name,
    signedGasflaschenklinikAt: row.signed_gasflaschenklinik_at,
    signatureGasflaschenklinikUrl: row.signature_gasflaschenklinik_url,
    sig2Name: row.sig2_name,
    signedStaffEssenzAt: row.signed_staffessenz_at,
    signatureStaffEssenzUrl: row.signature_staffessenz_url,
    corrections: (row.bottle_entry_corrections ?? []).map((c: any) => ({
      id: c.id,
      prevFive: c.prev_five_kg,
      prevEleven: c.prev_eleven_kg,
      prevReject: c.prev_reject,
      newFive: c.new_five_kg,
      newEleven: c.new_eleven_kg,
      newReject: c.new_reject,
      note: c.note ?? '',
      sig1Name: c.sig1_name,
      sig1At: c.sig1_confirmed_at,
      sig2Name: c.sig2_name,
      sig2At: c.sig2_confirmed_at,
    })),
  };
}

async function fetchEntriesForMonth(monthStart: string, monthEnd: string): Promise<Record<string, BottleEntry>> {
  const { data, error } = await supabase
    .from('bottle_entries')
    .select('*, bottle_entry_corrections(*)')
    .gte('entry_date', monthStart)
    .lte('entry_date', monthEnd);
  if (error) {
    console.error('Fehler beim Laden der Einträge:', error);
    return {};
  }
  const map: Record<string, BottleEntry> = {};
  (data ?? []).forEach((row) => {
    map[row.entry_date] = rowToEntry(row);
  });
  return map;
}

async function upsertEntryNumbers(entry: BottleEntry): Promise<string> {
  const { data, error } = await supabase
    .from('bottle_entries')
    .upsert(
      {
        id: entry.id,
        entry_date: entry.entryDate,
        five_kg_count: entry.fiveKgCount,
        eleven_kg_count: entry.elevenKgCount,
        reject_count: entry.rejectCount,
      },
      { onConflict: 'entry_date' },
    )
    .select()
    .single();
  if (error) throw error;
  return data.id as string;
}

// ---------------------------------------------------------------------------
// 3. Hauptkomponente
// ---------------------------------------------------------------------------

export default function BottleTrackerApp() {
  const [tab, setTab] = useState<Tab>('heute');
  const [loading, setLoading] = useState(true);
  const todayDateKey = useMemo(() => todayKey(0), []);

  const [entries, setEntries] = useState<Record<string, BottleEntry>>({});
  const [step, setStep] = useState<EntryStep>('entry');
  const [draft, setDraft] = useState({ five: 0, eleven: 0, reject: 0 });
  const [signerNameDraft, setSignerNameDraft] = useState('');

  const [wocheWeekOffset, setWocheWeekOffset] = useState(0);

  const [exportRangeType, setExportRangeType] = useState<'woche' | 'monat' | 'custom'>('woche');
  const [exportFrom, setExportFrom] = useState(todayKey(0));
  const [exportTo, setExportTo] = useState(todayKey(0));

  const [correctingDate, setCorrectingDate] = useState<string | null>(null);
  const [correctionStep, setCorrectionStep] = useState<'entry' | 'sign1' | 'sign2'>('entry');
  const [correctionDraft, setCorrectionDraft] = useState({ five: 0, eleven: 0, reject: 0 });
  const [correctionNote, setCorrectionNote] = useState('');
  const [correctionSignerNameDraft, setCorrectionSignerNameDraft] = useState('');
  const [correctionSig1, setCorrectionSig1] = useState<{ name: string; at: string; dataUrl: string } | null>(null);

  // -------------------------------------------------------------------------
  // Laden: aktueller Monat beim Start, neu laden bei Monatswechsel im Export
  // -------------------------------------------------------------------------
  async function reloadCurrentMonth() {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().slice(0, 10);
    const data = await fetchEntriesForMonth(monthStart, monthEnd);
    setEntries(data);
  }

  useEffect(() => {
    (async () => {
      setLoading(true);
      await reloadCurrentMonth();
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const todayEntry = entries[todayDateKey] ?? emptyEntry(todayDateKey);
  const todayComplete = Boolean(todayEntry.signedGasflaschenklinikAt && todayEntry.signedStaffEssenzAt);

  useEffect(() => {
    if (todayComplete) setStep('done');
  }, [todayComplete]);

  function patchEntry(dateKey: string, patch: Partial<BottleEntry>) {
    setEntries((prev) => ({
      ...prev,
      [dateKey]: { ...(prev[dateKey] ?? emptyEntry(dateKey)), ...patch },
    }));
  }

  // -------------------------------------------------------------------------
  // Tageserfassung: Zahlen speichern, dann zwei Unterschriften
  // -------------------------------------------------------------------------
  async function proceedToSignatures() {
    const patched: BottleEntry = {
      ...(entries[todayDateKey] ?? emptyEntry(todayDateKey)),
      fiveKgCount: draft.five,
      elevenKgCount: draft.eleven,
      rejectCount: draft.reject,
    };
    try {
      const id = await upsertEntryNumbers(patched);
      patchEntry(todayDateKey, { ...patched, id });
      setStep('sign1');
      setSignerNameDraft('');
    } catch (err) {
      console.error(err);
      alert('Speichern fehlgeschlagen. Bitte Internetverbindung prüfen und erneut versuchen.');
    }
  }

  async function handleSignatureSaved(who: 'gasflaschenklinik' | 'staffessenz', name: string, dataUrl: string) {
    const entry = entries[todayDateKey];
    if (!entry?.id) return;
    try {
      const path = `${todayDateKey}-${who}-${Date.now()}.png`;
      const url = await uploadSignature(dataUrl, path);
      const now = new Date().toISOString();

      if (who === 'gasflaschenklinik') {
        await supabase
          .from('bottle_entries')
          .update({ sig1_name: name, signed_gasflaschenklinik_at: now, signature_gasflaschenklinik_url: url })
          .eq('id', entry.id);
        patchEntry(todayDateKey, { sig1Name: name, signedGasflaschenklinikAt: now, signatureGasflaschenklinikUrl: url });
        setStep('sign2');
        setSignerNameDraft('');
      } else {
        await supabase
          .from('bottle_entries')
          .update({ sig2_name: name, signed_staffessenz_at: now, signature_staffessenz_url: url })
          .eq('id', entry.id);
        patchEntry(todayDateKey, { sig2Name: name, signedStaffEssenzAt: now, signatureStaffEssenzUrl: url });
        setStep('done');
      }
    } catch (err) {
      console.error(err);
      alert('Unterschrift konnte nicht gespeichert werden. Bitte erneut versuchen.');
    }
  }

  // -------------------------------------------------------------------------
  // Korrektur eines bereits abgeschlossenen Tages
  // -------------------------------------------------------------------------
  function openCorrection(dateKey: string) {
    const e = entries[dateKey];
    if (!e) return;
    setCorrectingDate(dateKey);
    setCorrectionStep('entry');
    setCorrectionDraft({ five: e.fiveKgCount, eleven: e.elevenKgCount, reject: e.rejectCount });
    setCorrectionNote('');
    setCorrectionSignerNameDraft('');
    setCorrectionSig1(null);
  }

  async function confirmCorrectionSignature(name: string, dataUrl: string) {
    if (!correctingDate) return;
    const entry = entries[correctingDate];
    if (!entry?.id) return;
    const now = new Date().toISOString();

    if (correctionStep === 'sign1') {
      setCorrectionSig1({ name, at: now, dataUrl });
      setCorrectionStep('sign2');
      setCorrectionSignerNameDraft('');
      return;
    }

    // sign2 -> Korrektur abschließen und in Supabase speichern
    if (!correctionSig1) return;
    try {
      const path1 = `${correctingDate}-correction1-${Date.now()}.png`;
      const path2 = `${correctingDate}-correction2-${Date.now()}.png`;
      const [url1, url2] = await Promise.all([
        uploadSignature(correctionSig1.dataUrl, path1),
        uploadSignature(dataUrl, path2),
      ]);

      await supabase.from('bottle_entry_corrections').insert({
        entry_id: entry.id,
        prev_five_kg: entry.fiveKgCount,
        prev_eleven_kg: entry.elevenKgCount,
        prev_reject: entry.rejectCount,
        new_five_kg: correctionDraft.five,
        new_eleven_kg: correctionDraft.eleven,
        new_reject: correctionDraft.reject,
        note: correctionNote,
        sig1_name: correctionSig1.name,
        sig1_confirmed_at: correctionSig1.at,
        sig1_signature_url: url1,
        sig2_name: name,
        sig2_confirmed_at: now,
        sig2_signature_url: url2,
      });

      await supabase
        .from('bottle_entries')
        .update({
          five_kg_count: correctionDraft.five,
          eleven_kg_count: correctionDraft.eleven,
          reject_count: correctionDraft.reject,
        })
        .eq('id', entry.id);

      patchEntry(correctingDate, {
        fiveKgCount: correctionDraft.five,
        elevenKgCount: correctionDraft.eleven,
        rejectCount: correctionDraft.reject,
        corrections: [
          ...entry.corrections,
          {
            prevFive: entry.fiveKgCount,
            prevEleven: entry.elevenKgCount,
            prevReject: entry.rejectCount,
            newFive: correctionDraft.five,
            newEleven: correctionDraft.eleven,
            newReject: correctionDraft.reject,
            note: correctionNote,
            sig1Name: correctionSig1.name,
            sig1At: correctionSig1.at,
            sig2Name: name,
            sig2At: now,
          },
        ],
      });

      setCorrectingDate(null);
      setCorrectionSig1(null);
    } catch (err) {
      console.error(err);
      alert('Korrektur konnte nicht gespeichert werden. Bitte erneut versuchen.');
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-400 text-sm">
        Lädt…
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col pb-20 max-w-md mx-auto relative">
      <header className="bg-white border-b border-slate-300 px-4 py-3.5 flex items-center gap-2.5">
        <img src="/logo.png" alt="Firmenlogo" className="h-8 w-auto" />
        <div>
          <p className="text-sm font-bold text-navy">Flaschenaufbereitung</p>
          <p className="text-[11px] text-slate-500">Gasflaschenklinik · StaffEssenz GmbH</p>
        </div>
      </header>

      <main className="flex-1 p-4">
        {tab === 'heute' && (
          <HeuteView
            dateKey={todayDateKey}
            entry={todayEntry}
            step={step}
            draft={draft}
            setDraft={setDraft}
            signerNameDraft={signerNameDraft}
            setSignerNameDraft={setSignerNameDraft}
            onProceedToSignatures={proceedToSignatures}
            onSignatureSaved={handleSignatureSaved}
            onOpenCorrection={() => openCorrection(todayDateKey)}
          />
        )}
        {tab === 'woche' && (
          <WocheView
            entries={entries}
            weekOffset={wocheWeekOffset}
            setWeekOffset={setWocheWeekOffset}
            onOpenCorrection={openCorrection}
          />
        )}
        {tab === 'monat' && (
          <MonatView
            entries={entries}
            rangeType={exportRangeType}
            setRangeType={setExportRangeType}
            exportFrom={exportFrom}
            setExportFrom={setExportFrom}
            exportTo={exportTo}
            setExportTo={setExportTo}
          />
        )}
      </main>

      {correctingDate && (
        <CorrectionOverlay
          dateKey={correctingDate}
          step={correctionStep}
          draft={correctionDraft}
          setDraft={setCorrectionDraft}
          note={correctionNote}
          setNote={setCorrectionNote}
          signerNameDraft={correctionSignerNameDraft}
          setSignerNameDraft={setCorrectionSignerNameDraft}
          onCancel={() => setCorrectingDate(null)}
          onToSign={() => setCorrectionStep('sign1')}
          onConfirmSignature={confirmCorrectionSignature}
        />
      )}

      <BottomNav tab={tab} onChange={setTab} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// 4. "Heute": Zahlen erfassen + zwei Unterschriften (mit Namensfeld)
// ---------------------------------------------------------------------------

function HeuteView({
  dateKey,
  entry,
  step,
  draft,
  setDraft,
  signerNameDraft,
  setSignerNameDraft,
  onProceedToSignatures,
  onSignatureSaved,
  onOpenCorrection,
}: {
  dateKey: string;
  entry: BottleEntry;
  step: EntryStep;
  draft: { five: number; eleven: number; reject: number };
  setDraft: React.Dispatch<React.SetStateAction<{ five: number; eleven: number; reject: number }>>;
  signerNameDraft: string;
  setSignerNameDraft: (v: string) => void;
  onProceedToSignatures: () => void;
  onSignatureSaved: (who: 'gasflaschenklinik' | 'staffessenz', name: string, dataUrl: string) => void;
  onOpenCorrection: () => void;
}) {
  const label = formatDateLabel(dateKey);

  if (step === 'done') {
    return (
      <div className="bg-white rounded-2xl border border-slate-300 p-5">
        <div className="flex flex-col items-center gap-2 mb-3">
          <span className="w-14 h-14 rounded-full bg-emerald-50 flex items-center justify-center text-emerald-600">
            <Check size={26} />
          </span>
          <span className="text-xs font-semibold bg-emerald-50 text-emerald-700 rounded-full px-2.5 py-1">
            Abgeschlossen
          </span>
        </div>
        <p className="text-center text-sm text-slate-500 mb-4">{label}</p>
        <dl className="text-sm divide-y divide-slate-100">
          <Row label="5 kg Flaschen" value={entry.fiveKgCount} />
          <Row label="11 kg Flaschen" value={entry.elevenKgCount} />
          <Row label="Aussortiert" value={entry.rejectCount} accent="red" />
          <Row label="Gesamt" value={entry.fiveKgCount + entry.elevenKgCount} accent="navy" bold />
        </dl>
        <div className="flex gap-3 mt-4">
          <SignatureThumb label="Gasflaschenklinik" name={entry.sig1Name} time={entry.signedGasflaschenklinikAt} />
          <SignatureThumb label="StaffEssenz" name={entry.sig2Name} time={entry.signedStaffEssenzAt} />
        </div>
        {entry.corrections.length > 0 && <CorrectionHistory corrections={entry.corrections} />}
        <button
          type="button"
          onClick={onOpenCorrection}
          className="w-full min-h-[48px] mt-4 rounded-xl border-2 border-slate-300 text-slate-700 font-semibold flex items-center justify-center gap-2"
        >
          <PenLine size={18} />
          Eintrag korrigieren
        </button>
      </div>
    );
  }

  if (step === 'sign1' || step === 'sign2') {
    const who = step === 'sign1' ? 'Vorarbeiter Gasflaschenklinik' : 'Vorarbeiter StaffEssenz GmbH';
    return (
      <SignatureStep
        title={`Unterschrift: ${who}`}
        dateLabel={label}
        name={signerNameDraft}
        onNameChange={setSignerNameDraft}
        confirmLabel={step === 'sign1' ? 'Weiter' : 'Abschließen'}
        onConfirm={(dataUrl) =>
          onSignatureSaved(step === 'sign1' ? 'gasflaschenklinik' : 'staffessenz', signerNameDraft.trim(), dataUrl)
        }
      />
    );
  }

  const total = draft.five + draft.eleven;
  return (
    <div className="bg-white rounded-2xl border border-slate-300 p-5">
      <p className="text-sm font-bold text-navy mb-1">Tageserfassung</p>
      <p className="text-xs text-slate-500 mb-4">{label}</p>

      <Stepper label="Regulär aufbereitet · 5 kg" value={draft.five} tone="teal" onChange={(v) => setDraft((d) => ({ ...d, five: v }))} />
      <Stepper label="Regulär aufbereitet · 11 kg" value={draft.eleven} tone="navy" onChange={(v) => setDraft((d) => ({ ...d, eleven: v }))} />
      <Stepper label="Aussortierte Flaschen" value={draft.reject} tone="red" onChange={(v) => setDraft((d) => ({ ...d, reject: v }))} />

      <div className="flex items-center justify-between bg-navy text-white rounded-xl px-4 py-3 mt-1">
        <span className="text-sm font-semibold">Gesamt (5kg + 11kg)</span>
        <span className="text-xl font-bold">{total}</span>
      </div>

      <button
        type="button"
        onClick={onProceedToSignatures}
        className="w-full min-h-[52px] mt-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-semibold flex items-center justify-center gap-2"
      >
        <PenLine size={18} />
        Weiter zur Unterschrift
      </button>
    </div>
  );
}

function Row({ label, value, accent, bold }: { label: string; value: number; accent?: 'red' | 'navy'; bold?: boolean }) {
  const color = accent === 'red' ? 'text-red-700' : accent === 'navy' ? 'text-navy' : 'text-slate-900';
  return (
    <div className="flex items-center justify-between py-2">
      <span className="text-slate-600">{label}</span>
      <span className={`${color} ${bold ? 'font-bold' : 'font-semibold'}`}>{value}</span>
    </div>
  );
}

function SignatureThumb({ label, name, time }: { label: string; name: string | null; time: string | null }) {
  const timeLabel = time ? new Date(time).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
  return (
    <div className="flex-1 border border-slate-200 rounded-lg p-2 text-center">
      <Check size={16} className="mx-auto text-emerald-600" />
      <p className="text-[10px] text-slate-700 font-semibold mt-1">{name}</p>
      <p className="text-[10px] text-slate-500">{label} · {timeLabel}</p>
    </div>
  );
}

function CorrectionHistory({ corrections }: { corrections: Correction[] }) {
  return (
    <div className="mt-4 pt-3 border-t border-dashed border-slate-300 text-left">
      <p className="text-[11.5px] font-bold text-slate-500 mb-2">Korrekturverlauf</p>
      {corrections.map((c, i) => (
        <div key={c.id ?? i} className="text-[11.5px] bg-slate-50 rounded-lg p-2.5 mb-1.5">
          <div className="text-navy font-semibold">
            5kg {c.prevFive}→{c.newFive} · 11kg {c.prevEleven}→{c.newEleven} · Ausschuss {c.prevReject}→{c.newReject}
          </div>
          <div className="text-slate-500 mt-0.5">
            {c.note && <>{c.note} · </>}
            bestätigt von <b>{c.sig1Name}</b> (Gasflaschenklinik) und <b>{c.sig2Name}</b> (StaffEssenz)
          </div>
        </div>
      ))}
    </div>
  );
}

const stepperTone: Record<string, string> = {
  teal: 'bg-teal-50 text-teal-800',
  navy: 'bg-sky-50 text-navy',
  red: 'bg-red-50 text-red-700',
};

function Stepper({
  label,
  value,
  tone,
  onChange,
}: {
  label: string;
  value: number;
  tone: 'teal' | 'navy' | 'red';
  onChange: (v: number) => void;
}) {
  function handleTyped(raw: string) {
    const digitsOnly = raw.replace(/[^0-9]/g, '');
    onChange(digitsOnly === '' ? 0 : parseInt(digitsOnly, 10));
  }
  return (
    <div className={`rounded-xl p-3.5 mb-3 ${stepperTone[tone]}`}>
      <p className="text-xs font-semibold mb-2.5">{label}</p>
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={() => onChange(Math.max(0, value - 1))} className="w-11 h-11 rounded-full bg-white shadow text-xl font-bold">−</button>
        <div className="flex-1 flex items-baseline justify-center gap-1.5">
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            value={value === 0 ? '' : String(value)}
            placeholder="0"
            onChange={(e) => handleTyped(e.target.value)}
            onFocus={(e) => e.target.select()}
            className="w-20 bg-transparent text-2xl font-bold text-center outline-none"
          />
          <span className="text-xs opacity-75">Flaschen</span>
        </div>
        <button type="button" onClick={() => onChange(value + 1)} className="w-11 h-11 rounded-full bg-white shadow text-xl font-bold">+</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 5. Unterschriften-Schritt mit Name + signature_pad
// ---------------------------------------------------------------------------

function SignatureStep({
  title,
  dateLabel,
  name,
  onNameChange,
  confirmLabel,
  onConfirm,
}: {
  title: string;
  dateLabel: string;
  name: string;
  onNameChange: (v: string) => void;
  confirmLabel: string;
  onConfirm: (dataUrl: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const padRef = useRef<SignaturePad | null>(null);
  const [hasDrawn, setHasDrawn] = useState(false);

  useEffect(() => {
    if (!canvasRef.current) return;
    const canvas = canvasRef.current;
    const ratio = Math.max(window.devicePixelRatio || 1, 1);
    canvas.width = canvas.offsetWidth * ratio;
    canvas.height = 220 * ratio;
    canvas.getContext('2d')?.scale(ratio, ratio);

    padRef.current = new SignaturePad(canvas, { minWidth: 1.5, maxWidth: 2.6, penColor: '#0E3B52' });
    padRef.current.addEventListener('endStroke', () => setHasDrawn(!padRef.current!.isEmpty()));

    return () => padRef.current?.off();
  }, []);

  function handleClear() {
    padRef.current?.clear();
    setHasDrawn(false);
  }

  function handleConfirm() {
    if (!padRef.current || padRef.current.isEmpty() || name.trim().length === 0) return;
    onConfirm(padRef.current.toDataURL('image/png'));
  }

  const canConfirm = hasDrawn && name.trim().length > 0;

  return (
    <div className="bg-white rounded-2xl border border-slate-300 p-5">
      <p className="text-sm font-bold text-navy mb-1">{title}</p>
      <p className="text-xs text-slate-500 mb-4">{dateLabel}</p>

      <label className="text-xs font-semibold text-slate-700 block mb-1">Vor- und Nachname</label>
      <input
        type="text"
        value={name}
        onChange={(e) => onNameChange(e.target.value)}
        placeholder="z. B. Hassan Youssef"
        className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm mb-4"
      />

      <label className="text-xs font-semibold text-slate-700 block mb-1">Unterschrift</label>
      <div className="border-2 border-dashed border-slate-300 rounded-xl overflow-hidden touch-none">
        <canvas ref={canvasRef} className="w-full block" style={{ height: 220, touchAction: 'none' }} />
      </div>
      <p className="text-xs text-slate-500 text-center mt-2">Namen eintragen, dann oben unterschreiben</p>

      <div className="flex gap-3 mt-3">
        <button type="button" onClick={handleClear} className="flex-1 min-h-[52px] rounded-xl border-2 border-slate-300 text-slate-700 font-semibold flex items-center justify-center gap-2">
          <Trash2 size={18} />
          Löschen
        </button>
        <button
          type="button"
          onClick={handleConfirm}
          disabled={!canConfirm}
          className="flex-1 min-h-[52px] rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-40 text-white font-semibold flex items-center justify-center gap-2"
        >
          <ArrowRight size={18} />
          {confirmLabel}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 6. Korrektur-Overlay (zwei Unterschriften mit Namen)
// ---------------------------------------------------------------------------

function CorrectionOverlay({
  dateKey,
  step,
  draft,
  setDraft,
  note,
  setNote,
  signerNameDraft,
  setSignerNameDraft,
  onCancel,
  onToSign,
  onConfirmSignature,
}: {
  dateKey: string;
  step: 'entry' | 'sign1' | 'sign2';
  draft: { five: number; eleven: number; reject: number };
  setDraft: React.Dispatch<React.SetStateAction<{ five: number; eleven: number; reject: number }>>;
  note: string;
  setNote: (v: string) => void;
  signerNameDraft: string;
  setSignerNameDraft: (v: string) => void;
  onCancel: () => void;
  onToSign: () => void;
  onConfirmSignature: (name: string, dataUrl: string) => void;
}) {
  const label = formatDateLabel(dateKey);

  if (step === 'entry') {
    return (
      <div className="fixed inset-0 z-30 bg-slate-900/55 flex items-end justify-center">
        <div className="w-full max-w-md bg-white rounded-t-3xl p-5 max-h-[90vh] overflow-y-auto">
          <p className="text-sm font-bold text-navy mb-1">Eintrag korrigieren</p>
          <p className="text-xs text-slate-500 mb-4">{label} · ursprüngliche Werte bleiben im Verlauf sichtbar</p>

          <Stepper label="5 kg Flaschen" value={draft.five} tone="teal" onChange={(v) => setDraft((d) => ({ ...d, five: v }))} />
          <Stepper label="11 kg Flaschen" value={draft.eleven} tone="navy" onChange={(v) => setDraft((d) => ({ ...d, eleven: v }))} />
          <Stepper label="Aussortierte Flaschen" value={draft.reject} tone="red" onChange={(v) => setDraft((d) => ({ ...d, reject: v }))} />

          <label className="text-xs font-semibold text-slate-700 block mb-1 mt-2">Grund der Korrektur (optional)</label>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="z. B. Zahlendreher beim Eintragen"
            className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm min-h-[70px] mb-4"
          />

          <div className="flex gap-3">
            <button type="button" onClick={onCancel} className="flex-1 min-h-[52px] rounded-xl border-2 border-slate-300 text-slate-700 font-semibold flex items-center justify-center gap-2">
              <X size={18} />
              Abbrechen
            </button>
            <button type="button" onClick={onToSign} className="flex-1 min-h-[52px] rounded-xl bg-teal-600 text-white font-semibold flex items-center justify-center gap-2">
              <ArrowRight size={18} />
              Weiter zur Bestätigung
            </button>
          </div>
        </div>
      </div>
    );
  }

  const who = step === 'sign1' ? 'Vorarbeiter Gasflaschenklinik' : 'Vorarbeiter StaffEssenz GmbH';

  return (
    <div className="fixed inset-0 z-30 bg-slate-900/55 flex items-end justify-center">
      <div className="w-full max-w-md bg-white rounded-t-3xl p-5">
        <SignatureStep
          title={`Korrektur bestätigen: ${who}`}
          dateLabel={`${label} · beide Vorarbeiter müssen bestätigen`}
          name={signerNameDraft}
          onNameChange={setSignerNameDraft}
          confirmLabel={step === 'sign1' ? 'Weiter' : 'Korrektur abschließen'}
          onConfirm={(dataUrl) => onConfirmSignature(signerNameDraft.trim(), dataUrl)}
        />
        <button type="button" onClick={onCancel} className="w-full min-h-[48px] mt-3 rounded-xl border-2 border-slate-300 text-slate-700 font-semibold flex items-center justify-center gap-2">
          <X size={18} />
          Abbrechen
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 7. "Woche": Mo-So Übersicht mit KW-Navigation
// ---------------------------------------------------------------------------

function WocheView({
  entries,
  weekOffset,
  setWeekOffset,
  onOpenCorrection,
}: {
  entries: Record<string, BottleEntry>;
  weekOffset: number;
  setWeekOffset: (fn: (n: number) => number) => void;
  onOpenCorrection: (dateKey: string) => void;
}) {
  const mondayKey = getMondayKeyForOffset(weekOffset);
  const kw = getISOWeekNumber(mondayKey);
  const sundayKey = addDaysToKey(mondayKey, 6);

  const rows = DAY_NAMES.map((name, i) => {
    const key = addDaysToKey(mondayKey, i);
    const e = entries[key];
    const isWeekend = WEEKEND_INDICES.includes(i);
    if (!e) return { key, name, five: null, eleven: null, reject: null, total: null, status: 'open' as const, isWeekend };
    const status: 'done' | 'pending' | 'open' =
      e.signedGasflaschenklinikAt && e.signedStaffEssenzAt
        ? 'done'
        : e.fiveKgCount || e.elevenKgCount || e.rejectCount
        ? 'pending'
        : 'open';
    return { key, name, five: e.fiveKgCount, eleven: e.elevenKgCount, reject: e.rejectCount, total: e.fiveKgCount + e.elevenKgCount, status, isWeekend };
  });

  const totals = rows.reduce(
    (acc, r) => ({ five: acc.five + (r.five ?? 0), eleven: acc.eleven + (r.eleven ?? 0), reject: acc.reject + (r.reject ?? 0) }),
    { five: 0, eleven: 0, reject: 0 },
  );

  return (
    <div className="bg-white rounded-2xl border border-slate-300 p-5">
      <div className="flex items-center justify-between mb-3">
        <button type="button" onClick={() => setWeekOffset((n) => n - 1)} className="w-9 h-9 rounded-full border border-slate-300 flex items-center justify-center">
          ←
        </button>
        <div className="text-center">
          <p className="text-sm font-bold text-navy">KW {kw}{weekOffset === 0 ? ' (aktuell)' : ''}</p>
          <p className="text-[11px] text-slate-500">{formatDateLabel(mondayKey)} – {formatDateLabel(sundayKey)}</p>
        </div>
        <button type="button" onClick={() => setWeekOffset((n) => n + 1)} className="w-9 h-9 rounded-full border border-slate-300 flex items-center justify-center">
          →
        </button>
      </div>
      {weekOffset !== 0 && (
        <button type="button" onClick={() => setWeekOffset(() => 0)} className="w-full min-h-[44px] mb-3 rounded-xl border-2 border-slate-300 text-slate-700 text-sm font-semibold">
          Zur aktuellen Woche
        </button>
      )}
      <p className="text-xs text-slate-500 mb-3">Auf "Fertig" tippen, um einen Tag nachträglich zu korrigieren.</p>

      <table className="w-full text-xs">
        <thead>
          <tr className="text-slate-400 border-b border-slate-100">
            <th className="text-left font-semibold py-2">Tag</th>
            <th className="font-semibold py-2">5 kg</th>
            <th className="font-semibold py-2">11 kg</th>
            <th className="font-semibold py-2">Gesamt</th>
            <th className="font-semibold py-2">Ausschuss</th>
            <th className="font-semibold py-2">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={`border-b border-slate-50 ${r.isWeekend ? 'bg-slate-50 text-slate-400' : ''}`}>
              <td className="py-2 font-semibold text-slate-900">{r.name}</td>
              <td className="py-2 text-center">{r.five ?? '–'}</td>
              <td className="py-2 text-center">{r.eleven ?? '–'}</td>
              <td className="py-2 text-center">{r.total ?? '–'}</td>
              <td className="py-2 text-center">{r.reject ?? '–'}</td>
              <td className="py-2 text-center">
                {r.status === 'done' ? (
                  <button type="button" onClick={() => onOpenCorrection(r.key)} className="text-[10.5px] font-semibold bg-emerald-50 text-emerald-700 rounded-full px-2 py-0.5">
                    Fertig
                  </button>
                ) : r.status === 'pending' ? (
                  <span className="text-[10.5px] font-semibold bg-amber-50 text-amber-700 rounded-full px-2 py-0.5">Offen</span>
                ) : (
                  <span className="text-[10.5px] font-semibold bg-slate-100 text-slate-400 rounded-full px-2 py-0.5">–</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-navy">
            <td className="py-2.5 font-bold text-navy">Gesamt Woche</td>
            <td className="py-2.5 text-center font-bold text-navy">{totals.five}</td>
            <td className="py-2.5 text-center font-bold text-navy">{totals.eleven}</td>
            <td className="py-2.5 text-center font-bold text-navy">{totals.five + totals.eleven}</td>
            <td className="py-2.5 text-center font-bold text-navy">{totals.reject}</td>
            <td></td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 8. "Monat": Admin-Übersicht + Export (PDF via Druckansicht, CSV)
// ---------------------------------------------------------------------------

function MonatView({
  entries,
  rangeType,
  setRangeType,
  exportFrom,
  setExportFrom,
  exportTo,
  setExportTo,
}: {
  entries: Record<string, BottleEntry>;
  rangeType: 'woche' | 'monat' | 'custom';
  setRangeType: (t: 'woche' | 'monat' | 'custom') => void;
  exportFrom: string;
  setExportFrom: (v: string) => void;
  exportTo: string;
  setExportTo: (v: string) => void;
}) {
  const now = new Date();
  const monthName = MONTH_NAMES[now.getMonth()];

  const totals = Object.values(entries).reduce(
    (acc, e) => ({ five: acc.five + e.fiveKgCount, eleven: acc.eleven + e.elevenKgCount, reject: acc.reject + e.rejectCount }),
    { five: 0, eleven: 0, reject: 0 },
  );

  function getSelectedRangeKeys(): { keys: string[]; label: string } {
    if (rangeType === 'woche') {
      const day = now.getDay();
      const mondayOffset = day === 0 ? -6 : 1 - day;
      const keys = Array.from({ length: 7 }, (_, i) => todayKey(mondayOffset + i));
      return { keys, label: `Woche vom ${formatDateLabel(keys[0])} bis ${formatDateLabel(keys[6])}` };
    }
    if (rangeType === 'monat') {
      const y = now.getFullYear();
      const m = now.getMonth();
      const first = new Date(y, m, 1);
      const last = new Date(y, m + 1, 0);
      const keys: string[] = [];
      for (let d = new Date(first); d <= last; d.setDate(d.getDate() + 1)) keys.push(d.toISOString().slice(0, 10));
      return { keys, label: `${MONTH_NAMES[m]} ${y}` };
    }
    const from = new Date(`${exportFrom}T00:00:00`);
    const to = new Date(`${exportTo}T00:00:00`);
    const keys: string[] = [];
    for (let d = new Date(from); d <= to; d.setDate(d.getDate() + 1)) keys.push(d.toISOString().slice(0, 10));
    return { keys, label: `${formatDateLabel(exportFrom)} bis ${formatDateLabel(exportTo)}` };
  }

  function rangeRows(keys: string[]) {
    return keys.map((key) => {
      const dow = new Date(`${key}T00:00:00`).getDay();
      const isWeekend = dow === 0 || dow === 6;
      const e = entries[key];
      if (!e) return { key, five: 0, eleven: 0, reject: 0, sig1Name: null, sig1At: null, sig2Name: null, sig2At: null, corrections: [] as Correction[], isWeekend };
      return {
        key, five: e.fiveKgCount, eleven: e.elevenKgCount, reject: e.rejectCount,
        sig1Name: e.sig1Name, sig1At: e.signedGasflaschenklinikAt,
        sig2Name: e.sig2Name, sig2At: e.signedStaffEssenzAt,
        corrections: e.corrections, isWeekend,
      };
    });
  }

  function timeOf(iso: string | null) {
    return iso ? new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
  }

  function exportPdf() {
    const { keys, label } = getSelectedRangeKeys();
    const rows = rangeRows(keys);
    const totalsRange = rows.reduce((acc, r) => ({ five: acc.five + r.five, eleven: acc.eleven + r.eleven, reject: acc.reject + r.reject }), { five: 0, eleven: 0, reject: 0 });

    const rowsHtml = rows.map((r) => `
      <tr${r.isWeekend ? ' style="background:#EEF1F4;color:#64748B;"' : ''}>
        <td>${formatDateLabel(r.key)}${r.isWeekend ? ' <span style="font-size:10px;">(Wochenende)</span>' : ''}</td>
        <td style="text-align:center;">${r.five}</td>
        <td style="text-align:center;">${r.eleven}</td>
        <td style="text-align:center;">${r.five + r.eleven}</td>
        <td style="text-align:center;">${r.reject}</td>
        <td style="text-align:center;">${r.sig1At ? `✓ ${r.sig1Name} (${timeOf(r.sig1At)})` : '–'}</td>
        <td style="text-align:center;">${r.sig2At ? `✓ ${r.sig2Name} (${timeOf(r.sig2At)})` : '–'}</td>
        <td style="text-align:center;">${r.corrections.length ? `⚠ ${r.corrections.length}x` : '–'}</td>
      </tr>
    `).join('');

    const correctionRows: string[] = [];
    rows.forEach((r) => {
      r.corrections.forEach((c) => {
        correctionRows.push(`
          <tr>
            <td>${formatDateLabel(r.key)}</td>
            <td>5 kg: ${c.prevFive} → ${c.newFive}<br>11 kg: ${c.prevEleven} → ${c.newEleven}<br>Ausschuss: ${c.prevReject} → ${c.newReject}</td>
            <td>${c.note || '<em>kein Grund angegeben</em>'}</td>
            <td>${c.sig1Name}<br>Gasflaschenklinik, ${timeOf(c.sig1At)}</td>
            <td>${c.sig2Name}<br>StaffEssenz, ${timeOf(c.sig2At)}</td>
          </tr>
        `);
      });
    });

    const html = `
      <!DOCTYPE html><html lang="de"><head><meta charset="UTF-8"><title>Flaschenaufbereitung Export</title>
      <style>
        body{font-family:Arial,Helvetica,sans-serif;color:#171B1F;padding:24px;}
        h1{font-size:18px;color:#0E3B52;margin-bottom:2px;}
        h2{font-size:14px;color:#0E3B52;margin-top:26px;}
        p.sub{color:#5A6472;font-size:12px;margin-top:0;margin-bottom:18px;}
        table{width:100%;border-collapse:collapse;font-size:12px;}
        th{background:#0E3B52;color:#fff;padding:8px 6px;text-align:left;}
        td{padding:7px 6px;border-bottom:1px solid #E2E8F0;vertical-align:top;}
        tfoot td{font-weight:700;border-top:2px solid #0E3B52;}
        @media print{ body{padding:0;} }
      </style></head>
      <body>
        <h1>Flaschenaufbereitung – Gasflaschenklinik / StaffEssenz GmbH</h1>
        <p class="sub">Zeitraum: ${label}</p>
        <table>
          <thead><tr><th>Datum</th><th>5 kg</th><th>11 kg</th><th>Gesamt</th><th>Ausschuss</th><th>Bestätigt: Gasflaschenklinik</th><th>Bestätigt: StaffEssenz</th><th>Korrigiert</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot><tr><td>Gesamt</td><td style="text-align:center;">${totalsRange.five}</td><td style="text-align:center;">${totalsRange.eleven}</td><td style="text-align:center;">${totalsRange.five + totalsRange.eleven}</td><td style="text-align:center;">${totalsRange.reject}</td><td></td><td></td><td></td></tr></tfoot>
        </table>
        ${correctionRows.length ? `<h2>Korrekturen im Zeitraum</h2><table><thead><tr><th>Datum</th><th>Änderung</th><th>Grund</th><th>Bestätigt: Gasflaschenklinik</th><th>Bestätigt: StaffEssenz</th></tr></thead><tbody>${correctionRows.join('')}</tbody></table>` : ''}
      </body></html>
    `;

    const w = window.open('', '_blank');
    if (!w) { alert('Bitte Pop-ups erlauben.'); return; }
    w.document.write(html);
    w.document.close();
    setTimeout(() => w.print(), 300);
  }

  function exportCsv() {
    const { keys, label } = getSelectedRangeKeys();
    const rows = rangeRows(keys);
    const totalsRange = rows.reduce((acc, r) => ({ five: acc.five + r.five, eleven: acc.eleven + r.eleven, reject: acc.reject + r.reject }), { five: 0, eleven: 0, reject: 0 });
    const csvSafe = (t: string) => String(t).replace(/;/g, ',').replace(/\r?\n/g, ' ');

    let csv = `Zeitraum: ${csvSafe(label)}\n\n`;
    csv += 'Datum;5 kg;11 kg;Gesamt;Ausschuss;Unterschrift Gasflaschenklinik;Unterschrift StaffEssenz;Korrigiert\n';
    rows.forEach((r) => {
      const s1 = r.sig1At ? `${r.sig1Name} (${timeOf(r.sig1At)})` : 'Nein';
      const s2 = r.sig2At ? `${r.sig2Name} (${timeOf(r.sig2At)})` : 'Nein';
      const korrigiert = r.corrections.length ? `Ja (${r.corrections.length}x)` : 'Nein';
      const datumLabel = formatDateLabel(r.key) + (r.isWeekend ? ' (Wochenende)' : '');
      csv += `${datumLabel};${r.five};${r.eleven};${r.five + r.eleven};${r.reject};${s1};${s2};${korrigiert}\n`;
    });
    csv += `Gesamt;${totalsRange.five};${totalsRange.eleven};${totalsRange.five + totalsRange.eleven};${totalsRange.reject};;;\n`;

    const lines: string[] = [];
    rows.forEach((r) => {
      r.corrections.forEach((c) => {
        lines.push(`${formatDateLabel(r.key)};5 kg ${c.prevFive}->${c.newFive};11 kg ${c.prevEleven}->${c.newEleven};Ausschuss ${c.prevReject}->${c.newReject};${csvSafe(c.note || 'kein Grund angegeben')};${csvSafe(c.sig1Name)} (Gasflaschenklinik, ${timeOf(c.sig1At)});${csvSafe(c.sig2Name)} (StaffEssenz, ${timeOf(c.sig2At)})`);
      });
    });
    if (lines.length) {
      csv += '\nKorrekturen im Zeitraum\n';
      csv += 'Datum;Änderung 5 kg;Änderung 11 kg;Änderung Ausschuss;Grund;Bestätigt: Gasflaschenklinik;Bestätigt: StaffEssenz\n';
      csv += lines.join('\n') + '\n';
    }

    const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `flaschenaufbereitung_${rangeType}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <div className="bg-white rounded-2xl border border-slate-300 p-5 mb-4">
        <p className="text-sm font-bold text-navy mb-3">Monatsübersicht · {monthName} {now.getFullYear()}</p>
        <div className="grid grid-cols-2 gap-2.5">
          <Tile label="5 kg Flaschen" value={totals.five} tone="teal" />
          <Tile label="11 kg Flaschen" value={totals.eleven} tone="navy" />
          <Tile label="Gesamt" value={totals.five + totals.eleven} tone="slate" />
          <Tile label="Ausschuss" value={totals.reject} tone="red" />
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-300 p-5">
        <p className="text-sm font-bold text-navy mb-3">Export</p>
        <div className="flex gap-2 mb-3 flex-wrap">
          <RangeToggle label="Diese Woche" active={rangeType === 'woche'} onClick={() => setRangeType('woche')} />
          <RangeToggle label="Dieser Monat" active={rangeType === 'monat'} onClick={() => setRangeType('monat')} />
          <RangeToggle label="Zeitraum wählen" active={rangeType === 'custom'} onClick={() => setRangeType('custom')} />
        </div>
        {rangeType === 'custom' && (
          <div className="flex gap-2 mb-3">
            <label className="flex-1 text-[11px] text-slate-500">
              Von
              <input type="date" value={exportFrom} onChange={(e) => setExportFrom(e.target.value)} className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-xs mt-1" />
            </label>
            <label className="flex-1 text-[11px] text-slate-500">
              Bis
              <input type="date" value={exportTo} onChange={(e) => setExportTo(e.target.value)} className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-xs mt-1" />
            </label>
          </div>
        )}
        <div className="flex gap-2">
          <button type="button" onClick={exportPdf} className="flex-1 min-h-[48px] rounded-xl bg-slate-700 text-white text-sm font-semibold flex items-center justify-center gap-2">
            Als PDF
          </button>
          <button type="button" onClick={exportCsv} className="flex-1 min-h-[48px] rounded-xl bg-teal-600 text-white text-sm font-semibold flex items-center justify-center gap-2">
            <Download size={16} />
            Als Excel/CSV
          </button>
        </div>
      </div>
    </>
  );
}

function RangeToggle({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-xs font-semibold rounded-lg px-3 py-2 ${active ? 'bg-navy text-white' : 'bg-slate-100 text-slate-500'}`}
    >
      {label}
    </button>
  );
}

function Tile({ label, value, tone }: { label: string; value: number; tone: 'teal' | 'navy' | 'slate' | 'red' }) {
  const toneClass = {
    teal: 'bg-teal-50 text-teal-800',
    navy: 'bg-sky-50 text-navy',
    slate: 'bg-slate-100 text-slate-700',
    red: 'bg-red-50 text-red-700',
  }[tone];
  return (
    <div className={`rounded-xl p-3.5 ${toneClass}`}>
      <p className="text-xs font-semibold mb-1">{label}</p>
      <p className="text-2xl font-bold">{value}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 9. Bottom-Navigation
// ---------------------------------------------------------------------------

function BottomNav({ tab, onChange }: { tab: Tab; onChange: (t: Tab) => void }) {
  const items: { key: Tab; label: string; icon: React.ReactNode }[] = [
    { key: 'heute', label: 'Heute', icon: <Home size={20} /> },
    { key: 'woche', label: 'Woche', icon: <CalendarDays size={20} /> },
    { key: 'monat', label: 'Monat (Admin)', icon: <BarChart3 size={20} /> },
  ];
  return (
    <nav className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-md bg-white border-t border-slate-300 flex z-20">
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          onClick={() => onChange(item.key)}
          className={`flex-1 flex flex-col items-center gap-0.5 py-2.5 text-[11px] font-semibold ${tab === item.key ? 'text-teal-600' : 'text-slate-400'}`}
        >
          {item.icon}
          {item.label}
        </button>
      ))}
    </nav>
  );
}
