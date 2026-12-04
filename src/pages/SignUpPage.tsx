import { registerRequest, savePending, toUser } from "@/features/auth/api";
import { getErrorMessage, getErrorStatus } from "@/shared/api/client";
import { useAuth } from "@/app/AuthContext";
import { useLocale } from "@/i18n/LocaleContext";
import { AuthLayout } from "@/shared/layout/AuthLayout";
import { isValidEmail, isValidUsername, suggestSduEmail } from "@/shared/lib/format";
import { checkPassword, emailName } from "@/shared/lib/password";
import { focusField } from "@/shared/lib/focusField";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { PasswordField } from "@/shared/ui/PasswordField";
import { PasswordHint, passwordProblemMessage } from "@/shared/ui/PasswordHint";
import { FormEvent, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { usePageTitle } from "@/shared/lib/pageTitle";

export function SignUpPage() {
  const { isAuthenticated } = useAuth();
  const { t } = useLocale();
  usePageTitle(t("signUpTitle"));
  const navigate = useNavigate();

  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [usernameError, setUsernameError] = useState<string>();
  const [emailError, setEmailError] = useState<string>();
  // "Did you mean …@sdu.edu.kz?" for a slip in the domain, shown once the
  // field is left (or the server refused the address); a tap fixes it.
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [emailTaken, setEmailTaken] = useState(false);
  const didYouMean = t("emailDidYouMean").split("{email}");
  const [passwordError, setPasswordError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [loading, setLoading] = useState(false);

  if (isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setUsernameError(undefined);
    setEmailError(undefined);
    setPasswordError(undefined);
    setFormError(undefined);

    setEmailTaken(false);

    // The first wrong field gets the cursor.
    let invalid: string | undefined;
    if (!username.trim()) {
      setUsernameError(t("createUsername"));
      invalid = "username";
    } else if (!isValidUsername(username.trim())) {
      setUsernameError(t("usernameFormat"));
      invalid = "username";
    }
    if (!isValidEmail(email)) {
      setEmailError(t("emailInvalidFormat"));
      invalid ??= "email";
    }
    const passwordProblem = checkPassword(password, [emailName(email), username]);
    if (passwordProblem) {
      setPasswordError(t(passwordProblemMessage[passwordProblem]));
      invalid ??= "password";
    }
    if (invalid) {
      focusField(invalid);
      return;
    }

    setLoading(true);
    try {
      const res = await registerRequest({ email, password, displayName: username.trim() });
      savePending({
        purpose: "signup",
        token: res.token,
        user: toUser(res.user),
        devCode: res.dev_verification_code,
      });
      navigate("/verify", { viewTransition: true });
    } catch (err) {
      const status = getErrorStatus(err);
      if (status === 400 && getErrorMessage(err)?.includes("email must")) {
        // Only staff emails may register outside @sdu.edu.kz (backend decides).
        setEmailError(t("invalidEmail"));
        setSuggestion(suggestSduEmail(email));
        focusField("email");
      } else if (status === 429) {
        setFormError(t("tooManyRequests"));
      } else if (status === 409) {
        // The backend reports which field collided in its error message.
        if (getErrorMessage(err)?.includes("display name")) {
          setUsernameError(t("usernameTaken"));
          focusField("username", true);
        } else {
          setEmailError(t("emailAlreadyUsed"));
          setEmailTaken(true);
          focusField("email");
        }
      } else {
        setFormError(t("signUpFailed"));
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout>
      <h1 className="mb-6 text-2xl font-bold text-primary">{t("signUpTitle")}</h1>
      <form className="space-y-4" onSubmit={handleSubmit} noValidate>
        <Input
          label={t("username")}
          name="username"
          autoComplete="nickname"
          placeholder={t("usernamePlaceholder")}
          value={username}
          onChange={(e) => {
            setUsername(e.target.value);
            setUsernameError(undefined);
          }}
          maxLength={20}
          error={usernameError}
        />
        <Input
          label={t("email")}
          name="email"
          type="email"
          autoComplete="email"
          placeholder={t("emailPlaceholder")}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setSuggestion(null);
            setEmailError(undefined);
            setEmailTaken(false);
          }}
          onBlur={() => setSuggestion(suggestSduEmail(email))}
          error={emailError}
          hint={
            suggestion ? (
              <>
                {didYouMean[0]}
                <button
                  type="button"
                  onClick={() => {
                    setEmail(suggestion);
                    setSuggestion(null);
                    setEmailError(undefined);
                  }}
                  className="tap relative break-words font-semibold text-primary-light underline underline-offset-2"
                >
                  {suggestion}
                </button>
                {didYouMean[1]}
              </>
            ) : emailTaken ? (
              // Already registered: the two ways on, with the address kept.
              <>
                <Link
                  viewTransition
                  to="/login"
                  state={{ email: email.trim() }}
                  className="tap relative font-semibold text-primary-light hover:underline"
                >
                  {t("logIn")}
                </Link>
                {" · "}
                <Link
                  viewTransition
                  to="/forgot-password"
                  state={{ email: email.trim() }}
                  className="tap relative font-semibold text-primary-light hover:underline"
                >
                  {t("forgotPassword")}
                </Link>
              </>
            ) : undefined
          }
        />
        <PasswordField
          label={t("password")}
          name="password"
          autoComplete="new-password"
          placeholder={t("passwordPlaceholder")}
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setPasswordError(undefined);
          }}
          error={passwordError}
        />
        {passwordError ? null : (
          <PasswordHint password={password} personal={[emailName(email), username]} />
        )}
        {formError ? (
          <p className="text-sm text-error" role="alert">
            {formError}
          </p>
        ) : null}
        <Button type="submit" size="lg" disabled={loading}>
          {loading ? t("loading") : t("signUp")}
        </Button>
      </form>
      <p className="mt-5 text-center text-sm text-label">
        {t("alreadyHaveAccount")}{" "}
        <Link viewTransition to="/login" className="tap relative font-semibold text-primary hover:underline">
          {t("logIn")}
        </Link>
      </p>
    </AuthLayout>
  );
}
