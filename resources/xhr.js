function loadRom(url, callback) {
	var xhr = new XMLHttpRequest();
	xhr.open('GET', url);
	xhr.responseType = 'arraybuffer';

	xhr.onload = function() {
		if (xhr.status >= 200 && xhr.status < 300) {
			callback(xhr.response);
		} else {
			console.error('Failed to load ROM/BIOS:', url, 'HTTP', xhr.status);
		}
	};
	xhr.onerror = function() {
		console.error('Network error loading:', url);
	};
	xhr.send();
}
