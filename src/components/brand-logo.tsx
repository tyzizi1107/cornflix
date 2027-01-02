import Image from "next/image";

const SIZES = {
  mobile: { frame: "h-[19px] w-[76px]", width: 76, height: 19 },
  compact: { frame: "h-[26px] w-[103px]", width: 103, height: 26 },
  header: { frame: "h-[35px] w-[138px]", width: 138, height: 35 },
  large: { frame: "h-[44px] w-[174px]", width: 174, height: 44 },
} as const;

export function BrandLogo({
  size = "header",
  priority = false,
}: {
  size?: keyof typeof SIZES;
  priority?: boolean;
}) {
  const dimensions = SIZES[size];

  return (
    <span className={`relative block shrink-0 ${dimensions.frame}`}>
      <Image
        src="/images/cornflix-wordmark.svg"
        alt=""
        width={dimensions.width}
        height={dimensions.height}
        priority={priority}
        className="h-full w-full object-contain"
      />
    </span>
  );
}
