import { useAsync, useExtraClients } from "../../lib/api";
import { navigate } from "../../lib/router";

/** "Operator" link for users on the API's operator allowlist (D28). Renders nothing for everyone else. */
export function OperatorLink() {
  const { operator } = useExtraClients();
  const me = useAsync(() => operator.me(), []);
  if (!me.data) return null;
  return (
    <a
      className="ds-action"
      href="/operator"
      onClick={(e) => {
        e.preventDefault();
        navigate("/operator");
      }}
    >
      Operator
    </a>
  );
}
