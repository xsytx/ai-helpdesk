import { useAuth } from "@/app/AuthContext";
import { forgotPasswordRequest, savePending } from "@/features/auth/api";
import { useLocale } from "@/i18n/LocaleContext";
import { getErrorStatus } from "@/shared/api/client";
import { AuthLayout } from "@/shared/layout/AuthLayout";
import { isValidEmail } from "@/shared/lib/format";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { FormEvent, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { usePageTitle } from "@/shared/lib/pageTitle";
import { focusField } from "@/shared/lib/focusField";

export function ForgotPasswordPage() {
  const { isAuthenticated } = useAuth();
  const { t } = useLocale();
  usePageTitle(t("forgotPassword").replace(/\?$/, ""));
  const navigate = useNavigate();
  // "Wrong address?" on the code page comes back here with the address typed.
  const typed = (useLocation().state as { email?: string } | null)?.email;
  const [email, setEmail] = useState(typed ?? "");
  const [emailError, setEmailError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [loading, setLoading] = useState(false);

  if (isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setEmailError(undefined);
    setFormError(undefined);
    if (!isValidEmail(email)) {
      setEmailError(t("emailInvalidFormat"));
      focusField("email");
      return;
    }

    setLoading(true);
    try {
      // The backend answers the same way whether or not the account exists,
      // so it can't be used to discover registered emails.
      const normalized = email.trim().toLowerCase();
      const devCode = await forgotPasswordRequest(normalized);
      savePending({ purpose: "reset", email: normalized, devCode });
      navigate("/verify", { viewTransition: true });
    } catch (err) {
      setFormError(getErrorStatus(err) === 429 ? t("tooManyRequests") : t("serverUnavailable"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout>
      <h1 className="mb-2 text-2xl font-bold text-primary">{t("forgotPassword")}</h1>
      <p className="mb-6 text-sm text-label">{t("forgotPasswordSubtitle")}</p>
      <form className="space-y-4" onSubmit={handleSubmit} noValidate>
        <Input
          label={t("email")}
          name="email"
          type="email"
          autoComplete="email"
          placeholder={t("emailPlaceholder")}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setEmailError(undefined);
          }}
          error={emailError}
        />
        {formError ? (
          <p className="text-sm text-error" role="alert">
            {formError}
          </p>
        ) : null}
        <Button type="submit" size="lg" disabled={loading}>
          {loading ? t("loading") : t("sendCode")}
        </Button>
      </form>
      <p className="mt-5 text-center text-sm text-label">
        <Link viewTransition to="/login" className="tap relative font-semibold text-primary hover:underline">
          {t("backToLogin")}
        </Link>
      </p>
    </AuthLayout>
  );
}
