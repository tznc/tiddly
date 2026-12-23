import «srs-core.def»

set_option velvet.semantics.termination "total"

prove_correct newCardsLast by
  velvet_vcgen [newCardsLast] with (expose_names; try finish)
  · have h := (filter_of_new (new_of_mem_first (cards := due) (limit := newLimit))).1
    rw [newCardsLast_eq, reviewed, Array.filter_append, ← reviewed, ← reviewed, h]
    · simp [reviewed]
    · simp
  · have h := (filter_of_new (new_of_mem_first (cards := due) (limit := newLimit))).2
    rw [newCardsLast_eq, newCards, Array.filter_append, ← newCards, ← newCards, h]
    · simp [reviewed, newCards]
    · simp
