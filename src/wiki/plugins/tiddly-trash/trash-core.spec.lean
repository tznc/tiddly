import «trash-core.types»

theorem isJournalByConfiguredTags_iff (tiddlerTags journalTags : Array String) :
    Pure.isJournalByConfiguredTags tiddlerTags journalTags = true ↔
      ∃ t, journalTags.contains t ∧ tiddlerTags.contains t := by
  unfold Pure.isJournalByConfiguredTags
  split
  · rename_i h
    simp [Array.size_eq_zero_iff.mp h]
  · simp [Array.any_eq_true, Std.HashSet.contains_ofList, Array.mem_iff_getElem]
