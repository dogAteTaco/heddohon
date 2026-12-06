/** Draws a chosen image as a centered square JPEG, leaving its metadata behind. */
export async function squareJpeg(file: Blob, side: number, maxBytes: number): Promise<Blob | null> {
	const bitmap = await createImageBitmap(file).catch(() => null);
	if (!bitmap) return null;
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = side;
	const context = canvas.getContext('2d');
	if (!context) {
		bitmap.close();
		return null;
	}
	context.fillStyle = '#d9d9d9';
	context.fillRect(0, 0, side, side);
	context.imageSmoothingQuality = 'high';
	const crop = Math.min(bitmap.width, bitmap.height);
	context.drawImage(
		bitmap,
		(bitmap.width - crop) / 2,
		(bitmap.height - crop) / 2,
		crop,
		crop,
		0,
		0,
		side,
		side
	);
	bitmap.close();
	for (const quality of [0.85, 0.6]) {
		const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
		if (blob && blob.size <= maxBytes) return blob;
	}
	return null;
}
