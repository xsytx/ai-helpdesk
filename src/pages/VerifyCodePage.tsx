import { returnToPath } from "@/features/auth/returnTo";
import { useAuth } from "@/app/AuthContext";
import {
  clearPending,
  forgotPasswordRequest,
  readPending,
  resendVerificationRequest,
  savePending,
  verifyEmailRequest,
  verifyResetCodeRequest,
} from "@/features/auth/api";
import { useLocale } from "@/i18n/LocaleContext";
import { getErrorStatus } from "@/shared/api/client";
import { AuthLayout } from "@/shared/layout/AuthLayout";
import { Button } from "@/shared/ui/Button";
import { OtpInput } from "@/shared/ui/OtpInput";
import { requestTour } from "@/features/onboarding/tour";
import { FormEvent, useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { usePageTitle } from "@/shared/lib/pageTitle";

const RESEND_WAIT_MS = 60_000;

/** Enter the emailed 6-digit code — after sign up, or after "Forgot password?". */
export function VerifyCodePage() {
  const { isAuthenticated, login } = useAuth();
  const { t } = useLocale();
  usePageTitle(t("checkEmailTitle"));
  const navigate = useNavigate();
  const [pending, setPending] = useState(readPending);

  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [shakeKey, setShakeKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  // Bumped to put the cursor back in the first box (after a wrong code).
  const [focusKey, setFocusKey] = useState(0);
  // A code was just sent: "Resend" waits a minute, like big sites, so a
  // student doesn't ask for several codes before the first one arrives.
  const [resendAt, setResendAt] = useState(() => Date.now() + RESEND_WAIT_MS);
  const [now, setNow] = useState(() => Date.now());
  const waitLeft = Math.max(0, Math.ceil((resendAt - now) / 1000));
  useEffect(() => {
    if (waitLeft <= 0) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [waitLeft > 0]);

  if (isAuthenticated) {
    return <Navigate to={returnToPath()} replace />;
  }

  if (!pending) {
    return <Navigate to="/login" replace />;
  }

  const email = pending.purpose === "signup" ? pending.user.email : pending.email;
  const [resetBefore, resetAfter] = t("resetCodeSent").split("{email}");

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void verify(code);
  }

  // The sixth digit (typed or pasted) checks the code at once.
  function handleCodeChange(next: string) {
    setCode(next);
    setError(undefined);
    if (next.length === 6 && code.length < 6 && !loading) void verify(next);
  }

  async function verify(code: string) {
    if (!pending) return;
    setError(undefined);
    setResent(false);
    if (code.length !== 6) {
      setError(t("codeIncomplete"));
      setShakeKey((k) => k + 1);
      return;
    }
    setLoading(true);
    try {
      if (pending.purpose === "signup") {
        await verifyEmailRequest(pending.token, code);
        clearPending();
        login({ ...pending.user, emailVerified: true }, pending.token);
        requestTour();
        navigate(returnToPath(), { viewTransition: true });
      } else {
        // Checked here so a wrong code is caught before the new-password step;
        // the code is only used up by /reset-password itself.
        await verifyResetCodeRequest(pending.email, code);
        clearPending();
        navigate("/reset-password", { viewTransition: true, state: { email: pending.email, code } });
      }
    } catch (err) {
      const status = getErrorStatus(err);
      if (status === 400) {
        // Start over in the first box, as big sites do.
        setShakeKey((k) => k + 1);
        setCode("");
        setFocusKey((k) => k + 1);
      }
      setError(
        status === 400 ? t("wrongCode") : status === 429 ? t("tooManyRequests") : t("serverUnavailable"),
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleResend() {
    if (!pending) return;
    setResending(true);
    setError(undefined);
    setResent(false);
    try {
      const devCode =
        pending.purpose === "signup"
          ? await resendVerificationRequest(pending.token)
          : await forgotPasswordRequest(pending.email);
      const next = { ...pending, devCode };
      savePending(next);
      setPending(next);
      setCode("");
      setResent(true);
      setResendAt(Date.now() + RESEND_WAIT_MS);
      setNow(Date.now());
      setFocusKey((k) => k + 1);
    } catch (err) {
      setError(getErrorStatus(err) === 429 ? t("tooManyRequests") : t("serverUnavailable"));
    } finally {
      setResending(false);
    }
  }

  return (
    <AuthLayout>
      <h1 className="mb-2 text-2xl font-bold text-primary">{t("checkEmailTitle")}</h1>
      {pending.purpose === "signup" ? (
        <p className="mb-6 text-sm text-label">
          {t("checkEmailSubtitle")} <span className="break-words font-medium text-primary">{email}</span>
        </p>
      ) : (
        // The server answers the same for any address (so the form can't be
        // used to find out who is registered): don't promise a code arrived.
        <p className="mb-6 text-sm text-label">
          {resetBefore}
          <span className="break-words font-medium text-primary">{email}</span>
          {resetAfter}{" "}
          <Link
            viewTransition
            to="/forgot-password"
            state={{ email }}
            onClick={clearPending}
            className="tap relative font-medium text-primary-light hover:underline"
          >
            {t("resetWrongEmail")}
          </Link>
        </p>
      )}
      <form className="space-y-5" onSubmit={handleSubmit}>
        <OtpInput
          value={code}
          onChange={handleCodeChange}
          error={Boolean(error)}
          shakeKey={shakeKey}
          focusKey={focusKey}
        />
        {resent && !error ? (
          <p className="text-center text-xs text-label" role="status">
            {t("codeResent")}
          </p>
        ) : null}
        {error ? (
          <p className="text-center text-xs text-error" role="alert">
            {error}
          </p>
        ) : null}
        {pending.devCode ? (
          <p className="rounded-xl bg-background-2 px-3 py-2 text-center text-xs text-label">
            {t("demoCodeHint")}: <span className="font-semibold text-primary">{pending.devCode}</span>
          </p>
        ) : null}
        <Button type="submit" size="lg" disabled={loading}>
          {loading ? t("loading") : t("verify")}
        </Button>
      </form>
      <div className="mt-5 flex flex-col items-center gap-2 text-sm">
        <button
          type="button"
          onClick={handleResend}
          disabled={resending || waitLeft > 0}
          className="tap relative font-medium text-primary-light hover:underline disabled:text-label disabled:no-underline"
        >
          {resending
            ? t("loading")
            : waitLeft > 0
              ? t("resendIn").replace("{time}", `${Math.floor(waitLeft / 60)}:${String(waitLeft % 60).padStart(2, "0")}`)
              : t("resendCode")}
        </button>
        <Link viewTransition to="/login" className="text-label hover:underline" onClick={clearPending}>
          {t("backToLogin")}
        </Link>
      </div>
    </AuthLayout>
  );
}
