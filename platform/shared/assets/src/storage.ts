export function isPrivateAssetId(id: string): boolean {
  return /^[a-f0-9]{64}\.[a-z0-9]{1,16}$/.test(id);
}
