import { restrictionFrom, restrictionText, takeBan } from "@/features/moderation/restrictions";
import { useAuth } from "@/app/AuthContext";
import {
  loginRequest,
  resendVerificationRequest,
  savePending,
  toUser,
} from "@/features/auth/api";
import { returnToPath } from "@/features/auth/returnTo";
import { getErrorStatus } from "@/shared/api/client";
import { useLocale } from "@/i18n/LocaleContext";
import { AuthLayout } from "@/shared/layout/AuthLayout";
import { isValidEmail } from "@/shared/lib/format";
import { focusField } from "@/shared/lib/focusField";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { PasswordField } from "@/shared/ui/PasswordField";
import { FormEvent, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { usePageTitle } from "@/shared/lib/pageTitle";

export function LoginPage() {
  const { isAuthenticated, login } = useAuth();
  const { t, locale } = useLocale();
  usePageTitle(t("login"));
  const navigate = useNavigate();
  const location = useLocation();
  const routeState = location.state as { notice?: string; email?: string } | null;
  const notice = routeState?.notice;

  // "Log in" from sign-up's "already registered" comes with the address typed.
  const [email, setEmail] = useState(routeState?.email ?? "");
  const [password, setPassword] = useState("");
  const [emailError, setEmailError] = useState<string>();
  const [passwordError, setPasswordError] = useState<string>();
  // Logged out because of a ban: say why and until when.
  const [formError, setFormError] = useState<string | undefined>(() => {
    const ban = takeBan();
    return ban ? restrictionText(ban, t, locale) : undefined;
  });
  const [loading, setLoading] = useState(false);

  if (isAuthenticated) {
    return <Navigate to={returnToPath()} replace />;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setPasswordError(undefined);
    setEmailError(undefined);
    setFormError(undefined);

    if (!isValidEmail(email)) {
      setEmailError(t("emailInvalidFormat"));
      focusField("email");
      return;
    }
    if (!password) {
      setPasswordError(t("enterPassword"));
      focusField("password");
      return;
    }
    if (password.length < 6) {
      setPasswordError(t("invalidCredentials"));
      focusField("password");
      return;
    }

    setLoading(true);
    try {
      const { token, user } = await loginRequest(email, password);
      if (!user.email_verified) {
        const devCode = await resendVerificationRequest(token).catch(() => undefined);
        savePending({ purpose: "signup", token, user: toUser(user), devCode });
        navigate("/verify", { viewTransition: true });
        return;
      }
      login(toUser(user), token);
      navigate(returnToPath(), { viewTransition: true });
    } catch (err) {
      const status = getErrorStatus(err);
      if (status === 401) {
        setPasswordError(t("invalidCredentials"));
        focusField("password", true);
      }
      else if (status === 403) {
        const ban = restrictionFrom(err);
        setFormError(ban ? restrictionText(ban, t, locale) : t("accountSuspended"));
      }
      else if (status === 429) setFormError(t("tooManyRequests"));
      else setFormError(t("serverUnavailable"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout>
      <h1 className="text-2xl font-bold text-primary">{t("loginTitle")}</h1>
      <p className="mb-6 mt-1 text-sm text-label">{t("loginSubtitle")}</p>
      {notice ? (
        <p className="mb-4 rounded-xl bg-background-2 px-3 py-2 text-sm text-primary">{notice}</p>
      ) : null}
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
        <PasswordField
          label={t("password")}
          name="password"
          autoComplete="current-password"
          placeholder={t("passwordPlaceholder")}
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setPasswordError(undefined);
          }}
          error={passwordError}
        />

        {formError ? (
          <p className="text-sm text-error" role="alert">
            {formError}
          </p>
        ) : null}

        <div className="flex justify-end">
          <Link viewTransition to="/forgot-password" className="tap relative text-sm font-medium text-primary-light hover:underline">
            {t("forgotPassword")}
          </Link>
        </div>

        <Button type="submit" size="lg" disabled={loading}>
          {loading ? t("loading") : t("logIn")}
        </Button>
      </form>
      <p className="mt-5 text-center text-sm text-label">
        {t("noAccount")}{" "}
        <Link viewTransition to="/signup" className="tap relative font-semibold text-primary hover:underline">
          {t("signUp")}
        </Link>
      </p>
    </AuthLayout>
  );
}
