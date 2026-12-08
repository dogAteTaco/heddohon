/** Convert the displayed volume fraction to an audio amplitude. */
export function volumeGain(volume: number): number {
	return volume ** 3;
}
