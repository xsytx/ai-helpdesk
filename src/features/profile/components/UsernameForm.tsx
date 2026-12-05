import { useAuth } from "@/app/AuthContext";
import { MutedNotice } from "@/features/moderation/components/Restrictions";
import { restrictionFrom, type Restriction } from "@/features/moderation/restrictions";
import { useLocale } from "@/i18n/LocaleContext";
import { getErrorStatus } from "@/shared/api/client";
import { focusField } from "@/shared/lib/focusField";
import { isValidUsername } from "@/shared/lib/format";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { useState, type FormEvent } from "react";
import { useChangeUsername } from "../api";

/** Settings → Username: the same rule as at sign-up, checked again by the server. */
export function UsernameForm() {
  const { t } = useLocale();
  const { user } = useAuth();
  const change = useChangeUsername();
  const [name, setName] = useState(user?.name ?? "");
  const [error, setError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [restricted, setRestricted] = useState<Restriction>();
  const [saved, setSaved] = useState(false);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setFormError(undefined);
    setSaved(false);
    const next = name.trim();
    if (!next) {
      setError(t("createUsername"));
    } else if (!isValidUsername(next)) {
      setError(t("usernameFormat"));
    } else if (next === user?.name) {
      setError(t("usernameSame"));
    }
    if (!next || !isValidUsername(next) || next === user?.name) {
      focusField("new-username", true);
      return;
    }
    change.mutate(next, {
      onSuccess: () => {
        setName(next);
        setSaved(true);
      },
      onError: (err) => {
        const r = restrictionFrom(err);
        if (r) return setRestricted(r);
        const status = getErrorStatus(err);
        if (status === 409) setError(t("usernameTaken"));
        else if (status === 400) setError(t("usernameFormat"));
        else return setFormError(t("usernameChangeFailed"));
        focusField("new-username", true);
      },
    });
  }

  return (
    <form className="space-y-4" onSubmit={handleSubmit} noValidate>
      <MutedNotice restriction={restricted} />
      <Input
        id="new-username"
        name="username"
        label={t("newUsername")}
        autoComplete="nickname"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={20}
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setError(undefined);
          setSaved(false);
        }}
        error={error}
      />
      {error ? null : <p className="-mt-2 text-xs text-label">{t("usernameHint")}</p>}
      {formError ? (
        <p className="text-sm text-error" role="alert">
          {formError}
        </p>
      ) : null}
      {saved ? (
        <p className="rounded-xl bg-background-2 px-3 py-2 text-sm text-primary" role="status">
          {t("usernameChanged")}
        </p>
      ) : null}
      <Button type="submit" className="w-full" disabled={change.isPending}>
        {change.isPending ? t("loading") : t("saveUsername")}
      </Button>
    </form>
  );
}
