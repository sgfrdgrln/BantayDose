import Image from "next/image";

export function Brand() {
  return (
    <Image
      src="/BantayDose-Logo.svg"
      width={178}
      height={36}
      alt="BantayDose"
      priority
      className="brand"
    />
  );
}
