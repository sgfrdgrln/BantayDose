
import { useLanguage } from "./language";
import Image from "next/image";
import { useState } from "react";
import { Check } from "lucide-react";

const portraits = [
  { id: "boy", label: "Boy" },
  { id: "girl", label: "Girl" },
  { id: "woman", label: "Woman" },
  { id: "man", label: "Man" },
  { id: "older-woman", label: "Older woman" },
  { id: "older-man", label: "Older man" },
] as const;

export function AccountAvatar({ id, size = 38 }: { id: unknown; size?: number }) {
  const portrait = portraits.find((item) => item.id === id);
  if (!portrait) return null;
  return (
    <Image className="avatar" src={`/avatars/${portrait.id}.webp`} alt=""
      width={size} height={size} unoptimized />
  );
}

export function AvatarPicker() {
  const { t } = useLanguage();
  const [selected, setSelected] = useState("");
  return (
    <fieldset className="avatar-picker">
      <legend>{t("Choose your avatar")} <span>{t("(optional)")}</span></legend>
      <div className="avatar-options">
        {portraits.map(({ id, label }) => (
          <label key={id}>
            <input type="radio" name="avatar" value={id}
              checked={selected === id} onChange={() => setSelected(id)} />
            <AccountAvatar id={id} size={56} />
            <span>{t(label)}</span>
            {selected === id && <Check className="avatar-check" size={18} aria-hidden="true" />}
          </label>
        ))}
      </div>
      {selected && <button type="button" className="clear-avatar" onClick={() => setSelected("")}>{t("Clear selection")}</button>}
    </fieldset>
  );
}
