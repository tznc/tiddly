import «shared-tags.def»

set_option velvet.semantics.termination "total"

prove_correct uniqueTags by
  velvet_vcgen [uniqueTags] with (expose_names; try finish)
  · intro t
    simp [Pure.uniqueTags]
    grind
  · intro i j hij hj
    have h : (Pure.uniqueTags tags).toList.Nodup := by simp [Pure.uniqueTags, nodup_eraseDups]
    rw [getElem!_pos _ i (by omega), getElem!_pos _ j hj]
    exact fun e => absurd (h.getElem_inj_iff.mp (by simpa using e)) (by omega)

prove_correct mergeTagLists by
  velvet_vcgen [mergeTagLists] with (expose_names; try finish)
  intro t
  simp [Pure.mergeTagLists, Pure.uniqueTags]
  grind
