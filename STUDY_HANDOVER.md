# Quran page reader: run and verify

From the repository root (Python 3.10+):

```sh
python3 -m pip install 'Flask>=2.2.2,<4'
python3 app.py
```

Open `http://127.0.0.1:5000/`. The navigation offers Page View, Page Edit, Topics Edit, ayahs by topic, and Search. Page and topic edits use the existing editor login and SQLite tables. There is no database migration. Standalone ayah bookmarks redirect to the page reader, and old search bookmarks open the page reader's search dialog.

Select an ayah on the page and then a word in its dark header to open inline search. Select a second word to form a phrase. **مسح التحديد** clears the search and its results. **إظهار الآية في الصفحة** focuses the selected result in the current mode. The arrows in the dark header select the adjacent ayah without reloading the browser. In edit mode only, the header also offers the link to the preceding ayah within the surah. The public reader displays linked ayahs in the related-ayah list.

Topic browsing uses the exact topic ID, not a name substring. Inline search retains the original vocalized words and highlights by token position. Root search is restricted to the explicitly sourced **د ي ن** sample; substring matches are not root evidence.

```sh
python3 -m unittest discover -s tests -v
python3 -m pip install websocket-client
python3 tests/study_browser.py
```

Set `CHROME` if Chromium is not at the default macOS Chrome path. The browser checks use a disposable profile and copy of the corpus for editor writes.
