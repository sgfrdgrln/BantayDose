"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { X, Clock3, UserRound, Check, CircleCheck, CircleAlert, CalendarDays, HandHeart, ClipboardCheck } from "lucide-react";
import { date, doseStatus, memberName, time, type Action, type Dose, type Snapshot } from "../lib/care";

const statusIcons = { recorded: CircleCheck, overdue: CircleAlert, unclaimed: Clock3, claimed: UserRound, upcoming: CalendarDays };

export function Status({dose, data}: {dose: Dose; data: Snapshot}) {
  const {kind,label} = doseStatus(dose,data);
  const Icon = statusIcons[kind];
  return <span className={"dose-status " + kind}><Icon size={19} aria-hidden="true"/>{label}</span>;
}

export function Medicine({dose}: {dose: Dose}) {
  return <Image alt="" className="medicine-icon" src={"/" + dose.appearance + ".webp"} width={54} height={54}/>;
}

type DetailProps = {
  dose: Dose; data: Snapshot; userId: string; onClose: () => void; canChange: boolean;
  busy: boolean; notice: string; act: (id: string, action: Action) => Promise<void>;
};

export function DoseDetails({dose, data, userId, onClose, canChange, busy, notice, act}: DetailProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [review, setReview] = useState(false);
  const owner = memberName(data, dose.owner_id);
  const mine = dose.owner_id === userId;
  const due = Date.parse(dose.scheduled_at) <= Date.parse(data.now);
  const reviewing = review && mine && !dose.recorded_at;
  const events = data.events.filter(event => event.dose_id === dose.id).reverse();
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return <dialog ref={dialog} className="dose-dialog" aria-labelledby="detail-title"
    onCancel={onClose} onClick={e => { if (e.target === dialog.current) onClose(); }}>
    <div className="dialog-body">
      <div className="dialog-heading"><span className="section-icon"><ClipboardCheck size={21}/></span><button aria-label="Close dose details" className="square" onClick={onClose}><X size={21}/></button></div>
      <h2 id="detail-title">{reviewing ? "Review confirmation" : "Dose details"}</h2>
      <p className="muted">{reviewing ? "Review these details before recording this dose as given." : date(dose.scheduled_at) + " · Manila time"}</p>
      <div className="detail-medicine"><Medicine dose={dose}/><div><strong>{dose.name}</strong><span>{data.patient} · {time(dose.scheduled_at)}</span></div></div>
      <Status dose={dose} data={data}/>
      {dose.recorded_at ? <p className="detail-note">{owner} recorded this as given at {time(dose.recorded_at)}.</p>
        : dose.owner_id && !mine ? <p className="detail-note">Check with {owner} about this dose.</p>
        : !dose.owner_id ? <p className="detail-note">Current owner: Unclaimed</p> : <p className="detail-note">You’re responsible for this dose.</p>}
      {!reviewing && <section className="timeline"><h3>Activity timeline</h3>
        {events.length === 0 ? <p className="muted">No activity recorded yet.</p> : <ol>{events.map(e =>
          <li key={e.id}><span className="timeline-dot"/><div><strong>{memberName(data,e.actor_id)}</strong> {e.kind === "claim" ? "claimed this dose" : "recorded this as given"}<small>{date(e.occurred_at)} · {time(e.occurred_at)}</small></div></li>)}</ol>}
      </section>}
      {notice && <p className="feedback" role="status">{notice}</p>}
      {!canChange && !busy && !dose.recorded_at && <p className="muted">Waiting for a fresh connection before changes are available.</p>}
      {!dose.recorded_at && !dose.owner_id && <button className="primary wide" disabled={!canChange} onClick={() => act(dose.id,"claim")}><HandHeart size={18}/>{busy ? "Saving…" : "I’ll handle this"}</button>}
      {!dose.recorded_at && mine && <div className="dialog-actions">
        {!due && <p className="muted">Recording opens at {time(dose.scheduled_at)}.</p>}
        {reviewing && <button className="secondary" onClick={() => setReview(false)} disabled={busy}>Cancel</button>}
        <button className="primary" disabled={!canChange || !due} onClick={() => {
          if (reviewing) void act(dose.id,"confirm"); else setReview(true);
        }}><Check size={18}/>{busy ? "Saving…" : reviewing ? "Confirm as given" : "Record as given"}</button>
      </div>}
      <p className="record-caption">A confirmation records a caregiver’s report.</p>
    </div>
  </dialog>;
}
