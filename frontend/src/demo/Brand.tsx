/** A tick and the signal that goes on from it. */
function Mark() {
  return (
    <svg
      width="37"
      height="37"
      viewBox="0 0 32 32"
      fill="none"
      stroke="#f59e0b"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <rect
        x="0.75"
        y="0.75"
        width="30.5"
        height="30.5"
        rx="8"
        fill="#1c1914"
        strokeOpacity="0.45"
        strokeWidth="1.5"
      />
      <path
        d="M5.5 17L9.8 21.3L17.2 11.5"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path d="M20.9 13A5.2 5.2 0 0 1 20.9 20" strokeWidth="2.2" />
      <path
        d="M23.5 10.2A9 9 0 0 1 23.5 22.8"
        strokeOpacity="0.65"
        strokeWidth="2.2"
      />
    </svg>
  );
}

export function Brand() {
  return (
    <div className="brand">
      <Mark />
      <div>
        <strong>
          Todo<span className="brand-v">v</span>iestin
        </strong>
        {/* The address the page is at, so the repository needs none. */}
        <small>{window.location.hostname}</small>
      </div>
    </div>
  );
}
