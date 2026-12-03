import { UserRound } from "lucide-react";
import type { CSSProperties } from "react";
import { shownName, type Account } from "../auth/accounts";

/** Avatar colors to pick from; the first is the app's accent. */
export const AVATAR_COLORS = ["#f07832", "#e5484d", "#d6409f", "#8e4ec6", "#3e63dd", "#0090ff", "#12a594", "#30a46c", "#ffb224", "#6f6e77"];

/** An account's picture, or its first letter on its color; a guest gets a plain person icon. */
export function Avatar({ account, size, className = "" }: { account: Account | null; size: number; className?: string }) {
  const style = { width: size, height: size, fontSize: size * 0.44, "--avatar-color": account?.color ?? AVATAR_COLORS[0] } as CSSProperties;
  if (!account) {
    return (
      <span className={`avatar avatar--guest ${className}`} style={style} aria-hidden="true">
        <UserRound style={{ width: size * 0.5, height: size * 0.5 }} />
      </span>
    );
  }
  return (
    <span className={`avatar ${className}`} style={style} aria-hidden="true">
      {account.avatar ? <img src={account.avatar} alt="" /> : shownName(account).charAt(0).toUpperCase()}
    </span>
  );
}

/** A picture file as a small square (center crop), small enough to keep in the account. */
export async function pictureFromFile(file: File, side = 160): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Pick an image file");
  if (file.size > 15 * 1024 * 1024) throw new Error("The picture is too big (15 MB at most)");
  const bitmap = await createImageBitmap(file);
  const crop = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = side;
  canvas.getContext("2d")!.drawImage(bitmap, (bitmap.width - crop) / 2, (bitmap.height - crop) / 2, crop, crop, 0, 0, side, side);
  bitmap.close();
  return canvas.toDataURL("image/webp", 0.85);
}
